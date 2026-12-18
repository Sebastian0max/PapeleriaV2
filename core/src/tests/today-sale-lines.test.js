import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestDb, resetTestDb } from "./helpers/postgres-test-db.js";

describe("today sale lines", () => {
  let app;
  let pool;
  let tenantId;
  let sellerToken;

  beforeAll(async () => {
    const state = await resetTestDb();
    pool = state.pool;
    tenantId = state.tenantId;
    const { buildApp } = await import("../app.js");
    app = buildApp();
    await app.ready();

    const login = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { usuario: "vendedor", password: "clave123" }
    });
    expect(login.statusCode).toBe(200);
    sellerToken = login.json().token;
  }, 30000);

  afterAll(async () => {
    if (app) await app.close();
    await closeTestDb();
  });

  it("exposes one line per product for a three-product sale", async () => {
    const { rows: products } = await pool.query(
      `INSERT INTO productos (tenant_id, codigo, nombre, precio_compra, precio_venta, stock, stock_minimo)
       VALUES
         ($1, 'HOY-A', 'Hoy A', 1, 100, 10, 0),
         ($1, 'HOY-B', 'Hoy B', 1, 200, 10, 0),
         ($1, 'HOY-C', 'Hoy C', 1, 300, 10, 0)
       RETURNING id, codigo`,
      [tenantId]
    );
    const byCode = new Map(products.map((product) => [product.codigo, product.id]));

    const sale = await app.inject({
      method: "POST",
      url: "/ventas",
      headers: { authorization: `Bearer ${sellerToken}` },
      payload: {
        productos: [
          { productoId: byCode.get("HOY-A"), cantidad: 2 },
          { productoId: byCode.get("HOY-B"), cantidad: 1 },
          { productoId: byCode.get("HOY-C"), cantidad: 3 }
        ]
      }
    });
    expect(sale.statusCode).toBe(200);
    const folio = sale.json().sale.folio;

    const sales = await app.inject({
      method: "GET",
      url: "/ventas",
      headers: { authorization: `Bearer ${sellerToken}` }
    });
    expect(sales.statusCode).toBe(200);
    const found = sales.json().sales.find((item) => item.folio === folio);
    expect(found).toBeTruthy();
    expect(found.detalles).toHaveLength(3);
    expect(found.detalles.map((line) => line.producto_nombre).sort()).toEqual(["Hoy A", "Hoy B", "Hoy C"]);
    expect(found.detalles.map((line) => Number(line.subtotal)).sort((a, b) => a - b)).toEqual([200, 200, 900]);
    expect(found.detalles.reduce((sum, line) => sum + Number(line.subtotal), 0)).toBe(Number(found.total));
  });
});
