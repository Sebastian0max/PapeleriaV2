import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hasPermission } from "../../../frontend/src/permissions.js";
import { closeTestDb, resetTestDb } from "./helpers/postgres-test-db.js";

describe("permission format between backend and frontend", () => {
  let app;
  let sellerUser;

  beforeAll(async () => {
    await resetTestDb();
    const { buildApp } = await import("../app.js");
    app = buildApp();
    await app.ready();

    const login = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { usuario: "vendedor", password: "clave123" }
    });
    expect(login.statusCode).toBe(200);
    sellerUser = login.json().user;
  }, 30000);

  afterAll(async () => {
    if (app) await app.close();
    await closeTestDb();
  });

  it("lets the frontend salesman permissions enable products, selling and today's sales", () => {
    expect(sellerUser.permisos).toContain("ventas_crear");
    expect(hasPermission(sellerUser, "productos:ver")).toBe(true);
    expect(hasPermission(sellerUser, "ventas:ver")).toBe(true);
    expect(hasPermission(sellerUser, "ventas:crear")).toBe(true);
    expect(hasPermission(sellerUser, "reportes:ver")).toBe(false);
    expect(hasPermission(sellerUser, "productos:crear")).toBe(false);
  });
});
