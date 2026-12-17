import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestDb, resetRawTestDb } from "./helpers/postgres-test-db.js";
import { runMigrationIfNeeded } from "../db/postgres-migrate.js";

describe("fresh postgres bootstrap", () => {
  let app;
  let pool;

  beforeAll(async () => {
    pool = await resetRawTestDb();
    await runMigrationIfNeeded();
    const { buildApp } = await import("../app.js");
    app = buildApp();
    await app.ready();
  }, 30000);

  afterAll(async () => {
    if (app) await app.close();
    await closeTestDb();
  });

  it("seeds default roles and the first admin user", async () => {
    const { rows: roles } = await pool.query("SELECT nombre FROM roles ORDER BY nombre");
    expect(roles.map((role) => role.nombre)).toEqual(["admin", "inventario", "vendedor"]);

    const { rows: users } = await pool.query("SELECT username FROM users ORDER BY username");
    expect(users.map((user) => user.username)).toContain("admin");

    const login = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { usuario: "admin", password: "admin123" }
    });
    expect(login.statusCode).toBe(200);
  });
});
