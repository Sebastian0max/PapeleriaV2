import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestDb, resetTestDb } from "./helpers/postgres-test-db.js";

describe("product cost visibility", () => {
  let app;
  let tenantId;
  let pool;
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

    await pool.query(
      `INSERT INTO productos (tenant_id, codigo, nombre, precio_compra, precio_venta, stock, stock_minimo)
       VALUES ($1, 'COSTO-1', 'Con costo', 123, 456, 10, 2)`,
      [tenantId]
    );
  }, 30000);

  afterAll(async () => {
    if (app) await app.close();
    await closeTestDb();
  });

  it("shows cost to admins but hides it from sellers even after caching", async () => {
    const adminResponse = await app.inject({
      method: "GET",
      url: "/productos",
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(adminResponse.statusCode).toBe(200);
    const adminProduct = adminResponse.json().products.find((product) => product.nombre === "Con costo");
    expect(adminProduct.costo).toBe(123);

    const sellerResponse = await app.inject({
      method: "GET",
      url: "/productos",
      headers: { authorization: `Bearer ${sellerToken}` }
    });
    expect(sellerResponse.statusCode).toBe(200);
    const sellerProduct = sellerResponse.json().products.find((product) => product.nombre === "Con costo");
    expect(sellerProduct).toBeTruthy();
    expect(sellerProduct).not.toHaveProperty("costo");
    expect(sellerProduct).not.toHaveProperty("precio_compra");
    expect(sellerProduct.precio).toBe(456);
  });
});
