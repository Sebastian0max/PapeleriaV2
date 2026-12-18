import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestDb, resetRawTestDb } from "./helpers/postgres-test-db.js";
import { runMigrationIfNeeded } from "../db/postgres-migrate.js";

describe("fresh postgres bootstrap", () => {
  let app;
  let pool;
  let generatedPassword;

  beforeAll(async () => {
    delete process.env.DEFAULT_ADMIN_PASSWORD;
    const logs = [];
    const originalLog = console.log;
    console.log = (...args) => {
      logs.push(args.join(" "));
      originalLog(...args);
    };
    try {
      pool = await resetRawTestDb();
      await runMigrationIfNeeded();
    } finally {
      console.log = originalLog;
    }
    const line = logs.find((entry) => entry.includes("Contraseña inicial"));
    generatedPassword = line?.match(/Contraseña inicial para \S+: (\S+)/)?.[1];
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

    expect(generatedPassword).toBeTruthy();
    expect(generatedPassword).not.toBe("admin123");

    const wrongLogin = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { usuario: "admin", password: "admin123" }
    });
    expect(wrongLogin.statusCode).toBe(401);

    const login = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { usuario: "admin", password: generatedPassword }
    });
    expect(login.statusCode).toBe(200);
  });
});
