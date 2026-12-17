import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestDb, resetTestDb } from "./helpers/postgres-test-db.js";

describe("inventory restock and low stock", () => {
  let app;
  let pool;
  let tenantId;
  let adminToken;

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
      payload: { usuario: "admin", password: "clave123" }
    });
    expect(login.statusCode).toBe(200);
    adminToken = login.json().token;
  }, 30000);

  afterAll(async () => {
    if (app) await app.close();
    await closeTestDb();
  });

  it("orders low stock products first and exposes counts", async () => {
    await pool.query(
      `INSERT INTO productos (tenant_id, codigo, nombre, precio_compra, precio_venta, stock, stock_minimo)
       VALUES
         ($1, 'AGOTADO-1', 'Agotado', 1, 2, 0, 2),
         ($1, 'BAJO-1', 'Bajo', 1, 2, 1, 2),
         ($1, 'NORMAL-1', 'Normal', 1, 2, 10, 2)`,
      [tenantId]
    );

    const response = await app.inject({
      method: "GET",
      url: "/productos",
      headers: { authorization: `Bearer ${adminToken}` }
    });

    expect(response.statusCode).toBe(200);
    const body = response.json();
    expect(body.products.map((product) => product.nombre)).toEqual(["Agotado", "Bajo", "Normal"]);
    expect(body.outOfStockCount).toBe(1);
    expect(body.lowStockCount).toBe(1);
  });

  it("restocks stock and records the movement", async () => {
    const { rows } = await pool.query(
      `SELECT id FROM productos WHERE tenant_id = $1 AND codigo = 'AGOTADO-1'`,
      [tenantId]
    );
    const productId = rows[0].id;

    const response = await app.inject({
      method: "POST",
      url: `/productos/${productId}/movimientos`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { tipo: "entrada", cantidad: 5, nota: "Llegó mercancía" }
    });

    expect(response.statusCode).toBe(200);
    expect(Number(response.json().product.cantidad_stock)).toBe(5);

    const { rows: movements } = await pool.query(
      `SELECT tipo, monto, descripcion FROM transactions WHERE tenant_id = $1 AND referencia_id = $2`,
      [tenantId, productId]
    );
    expect(movements).toHaveLength(1);
    expect(movements[0].tipo).toBe("entrada");
    expect(Number(movements[0].monto)).toBe(5);
    expect(movements[0].descripcion).toBe("Llegó mercancía");
  });
});
