import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestDb, resetTestDb } from "./helpers/postgres-test-db.js";
import { invalidateCache } from "../services/cache.js";

describe("cache permission boundary", () => {
  let app;
  let tenantId;

  beforeAll(async () => {
    const state = await resetTestDb();
    tenantId = state.tenantId;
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

  it("does not serve a cached report to a user without permission", async () => {
    invalidateCache(tenantId);
    const adminToken = await login("admin");
    const adminResponse = await app.inject({
      method: "GET",
      url: "/reportes/stock",
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(adminResponse.statusCode).toBe(200);

    const sellerToken = await login("vendedor");
    const sellerResponse = await app.inject({
      method: "GET",
      url: "/reportes/stock",
      headers: { authorization: `Bearer ${sellerToken}` }
    });
    expect(sellerResponse.statusCode).toBe(403);
  });
});
