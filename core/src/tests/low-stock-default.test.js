import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestDb, resetTestDb } from "./helpers/postgres-test-db.js";

describe("default minimum stock for low stock", () => {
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

    await pool.query(
      `INSERT INTO productos (tenant_id, codigo, nombre, precio_compra, precio_venta, stock, stock_minimo)
       VALUES
         ($1, 'MIN0-AGOTADO', 'Agotado sin minimo', 1, 2, 0, 0),
         ($1, 'MIN0-BAJO', 'Bajo sin minimo', 1, 2, 3, 0),
         ($1, 'MIN0-NORMAL', 'Normal sin minimo', 1, 2, 6, 0)`,
      [tenantId]
    );
  }, 30000);

  afterAll(async () => {
    if (app) await app.close();
    await closeTestDb();
  });

  it("treats stock_minimo 0 as a default minimum of 5 in products and reports", async () => {
    const productsResponse = await app.inject({
      method: "GET",
      url: "/productos",
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(productsResponse.statusCode).toBe(200);
    const products = productsResponse.json();
    expect(products.products.map((product) => product.nombre)).toEqual([
      "Agotado sin minimo",
      "Bajo sin minimo",
      "Normal sin minimo"
    ]);
    expect(products.lowStockCount).toBe(1);
    expect(products.outOfStockCount).toBe(1);

    const reportResponse = await app.inject({
      method: "GET",
      url: "/reportes/stock",
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(reportResponse.statusCode).toBe(200);
    expect(reportResponse.json().bajoStock.map((product) => product.nombre)).toContain("Bajo sin minimo");
    expect(reportResponse.json().bajoStock.map((product) => product.nombre)).not.toContain("Normal sin minimo");
  });
});
