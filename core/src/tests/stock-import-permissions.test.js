import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestDb, resetTestDb } from "./helpers/postgres-test-db.js";

describe("stock and import permissions", () => {
  let app;
  let tenantId;
  let pool;

  beforeAll(async () => {
    const state = await resetTestDb();
    tenantId = state.tenantId;
    pool = state.pool;
    const { buildApp } = await import("../app.js");
    app = buildApp();
    await app.ready();
  }, 30000);

  afterAll(async () => {
    if (app) await app.close();
    await closeTestDb();
  });

  async function login(usuario) {
    const response = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { usuario, password: "clave123" }
    });
    expect(response.statusCode).toBe(200);
    return response.json().token;
  }

  it("lets admins register stock entries and use import routes", async () => {
    const token = await login("admin");
    const headers = { authorization: `Bearer ${token}` };

    const created = await pool.query(
      `INSERT INTO productos (tenant_id, nombre, precio_venta, precio_compra, stock, stock_minimo)
       VALUES ($1, 'Papel Permiso', 1000, 500, 0, 1)
       RETURNING id`,
      [tenantId]
    );
    const productId = created.rows[0].id;

    const movement = await app.inject({
      method: "POST",
      url: `/productos/${productId}/movimientos`,
      headers,
      payload: { tipo: "entrada", cantidad: 3, nota: "Llegó mercancía" }
    });
    expect(movement.statusCode).toBe(200);

    const template = await app.inject({ method: "GET", url: "/importaciones/plantilla", headers });
    expect(template.statusCode).toBe(200);

    const logs = await app.inject({ method: "GET", url: "/importaciones/bitacora", headers });
    expect(logs.statusCode).toBe(200);
  });

  it("denies sellers on stock and import routes", async () => {
    const token = await login("vendedor");
    const headers = { authorization: `Bearer ${token}` };

    for (const url of ["/importaciones/plantilla", "/importaciones/bitacora"]) {
      const response = await app.inject({ method: "GET", url, headers });
      expect(response.statusCode, url).toBe(403);
    }
  });
});
