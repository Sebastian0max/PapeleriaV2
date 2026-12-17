import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestDb, resetTestDb } from "./helpers/postgres-test-db.js";

const ENDPOINTS = [
  "/exportar/ventas",
  "/exportar/productos",
  "/exportar/reportes",
  "/exportar/productos/pdf",
  "/exportar/ventas/pdf",
  "/exportar/ganancias"
];

describe("export permissions", () => {
  let app;

  beforeAll(async () => {
    await resetTestDb();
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

  it("allows admins to export", async () => {
    const token = await login("admin");
    const response = await app.inject({
      method: "GET",
      url: "/exportar/ventas",
      headers: { authorization: `Bearer ${token}` }
    });
    expect(response.statusCode).toBe(200);
  });

  it("denies sellers on every export endpoint", async () => {
    const token = await login("vendedor");
    for (const url of ENDPOINTS) {
      const response = await app.inject({
        method: "GET",
        url,
        headers: { authorization: `Bearer ${token}` }
      });
      expect(response.statusCode, url).toBe(403);
    }
  });
});
