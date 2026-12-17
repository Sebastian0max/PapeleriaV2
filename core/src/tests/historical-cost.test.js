import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestDb, resetTestDb } from "./helpers/postgres-test-db.js";
import { invalidateCache } from "../services/cache.js";

describe("historical sale cost", () => {
  let app;
  let pool;
  let tenantId;
  let adminToken;
  let sellerToken;

  beforeAll(async () => {
    const state = await resetTestDb();
    pool = state.pool;
    tenantId = state.tenantId;
    const { buildApp } = await import("../app.js");
    app = buildApp();
    await app.ready();

    for (const [usuario, password] of [["admin", "clave123"], ["vendedor", "clave123"]]) {
      const login = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { usuario, password }
      });
      expect(login.statusCode).toBe(200);
      if (usuario === "admin") adminToken = login.json().token;
      else sellerToken = login.json().token;
    }
  }, 30000);

  afterAll(async () => {
    if (app) await app.close();
    await closeTestDb();
  });

  it("keeps the cost captured at sale time in profits", async () => {
    const { rows } = await pool.query(
      `INSERT INTO productos (tenant_id, nombre, precio_venta, precio_compra, stock, stock_minimo)
       VALUES ($1, 'Costo Historico', 1000, 200, 5, 1)
       RETURNING id`,
      [tenantId]
    );
    const productId = rows[0].id;

    const sale = await app.inject({
      method: "POST",
      url: "/ventas",
      headers: { authorization: `Bearer ${sellerToken}` },
      payload: { productoId: productId, cantidad: 2 }
    });
    expect(sale.statusCode).toBe(200);

    await pool.query("UPDATE productos SET precio_compra = 500 WHERE id = $1", [productId]);
    invalidateCache(tenantId);

    const report = await app.inject({
      method: "GET",
      url: "/reportes/ganancias?periodo=dia",
      headers: { authorization: `Bearer ${adminToken}` }
    });

    expect(report.statusCode).toBe(200);
    expect(report.json().totalGanancia).toBe(1600);
    expect(report.json().costosEstimados).toBe(false);
  });

  it("uses current cost for old sales and marks it in the summary", async () => {
    const { rows: products } = await pool.query(
      `SELECT id, precio_compra FROM productos WHERE tenant_id = $1 AND nombre = 'Costo Historico'`,
      [tenantId]
    );
    const product = products[0];
    await pool.query("UPDATE productos SET precio_compra = 300 WHERE id = $1", [product.id]);

    const { rows: ventas } = await pool.query(
      `INSERT INTO ventas (tenant_id, folio, total, forma_pago, estatus)
       VALUES ($1, $2, 1000, 'efectivo', 'completada')
       RETURNING id`,
      [tenantId, `VTA-OLD-${Date.now()}`]
    );
    await pool.query(
      `INSERT INTO ventas_detalle (tenant_id, venta_id, producto_id, cantidad, precio_unitario, costo_unitario, subtotal)
       VALUES ($1, $2, $3, 1, 1000, 0, 1000)`,
      [tenantId, ventas[0].id, product.id]
    );
    invalidateCache(tenantId);

    const report = await app.inject({
      method: "GET",
      url: "/reportes/ganancias?periodo=dia",
      headers: { authorization: `Bearer ${adminToken}` }
    });

    expect(report.statusCode).toBe(200);
    expect(report.json().totalGanancia).toBe(2300);
    expect(report.json().costosEstimados).toBe(true);
  });
});
