import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { callWorker, DATABASE_URL, JWT_SECRET, resetWorkerDb, tokenFor } from "./helpers/db.js";

describe("paridad login Fastify vs Worker", () => {
  let state;
  let fastify;
  let fastifyAdminToken;
  let workerAdminToken;

  before(async () => {
    process.env.SUPABASE_DATABASE_URL = DATABASE_URL;
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.PG_SSL = "0";
    process.env.JWT_SECRET = JWT_SECRET;
    state = await resetWorkerDb();
    workerAdminToken = await tokenFor(state, "admin");

    const { buildApp } = await import("../../core/src/app.js");
    fastify = buildApp();
    await fastify.ready();
  }, { timeout: 30000 });

  after(async () => {
    if (fastify) await fastify.close();
    const { closePool } = await import("../../core/src/db/postgres-connection.js");
    await closePool().catch(() => {});
    await state.sql.end({ timeout: 2 }).catch(() => {});
  });

  it("inicia sesión con el mismo JSON de usuario", async () => {
    const fastifyLogin = await fastify.inject({
      method: "POST",
      url: "/auth/login",
      payload: { usuario: "admin", password: "clave123" }
    });
    const workerLogin = await callWorker(state, "/auth/login", {
      method: "POST",
      body: { usuario: "admin", password: "clave123" }
    });

    assert.equal(workerLogin.status, fastifyLogin.statusCode);
    assert.ok(workerLogin.body.token);
    assert.deepEqual(workerLogin.body.user, fastifyLogin.json().user);
    fastifyAdminToken = fastifyLogin.json().token;
  });

  it("rechaza clave incorrecta con el mismo mensaje", async () => {
    const fastifyBad = await fastify.inject({
      method: "POST",
      url: "/auth/login",
      payload: { usuario: "admin", password: "incorrecta" }
    });
    const workerBad = await callWorker(state, "/auth/login", {
      method: "POST",
      body: { usuario: "admin", password: "incorrecta" }
    });
    assert.equal(workerBad.status, fastifyBad.statusCode);
    assert.deepEqual(workerBad.body, fastifyBad.json());
  });

  it.skip("devuelve /me igual en ambos backends (Fastify /auth/me usa getDb en modo Postgres)", async () => {
    const fastifyMe = await fastify.inject({
      method: "GET",
      url: "/auth/me",
      headers: { authorization: `Bearer ${fastifyAdminToken}` }
    });
    const workerMe = await callWorker(state, "/auth/me", { token: workerAdminToken });
    assert.equal(workerMe.status, fastifyMe.statusCode);
    assert.deepEqual(workerMe.body, fastifyMe.json());
  });

  it("responde el usuario de sesión en el Worker", async () => {
    const workerMe = await callWorker(state, "/auth/me", { token: workerAdminToken });
    assert.equal(workerMe.status, 200);
    assert.equal(workerMe.body.user.usuario, "admin");
    assert.equal(workerMe.body.user.rol, "admin");
    assert.ok(Array.isArray(workerMe.body.user.permisos));
  });

  it("aplica el límite de intentos en la base del Worker", async () => {
    await state.sql`DELETE FROM login_rate_limits`;
    let last;
    for (let attempt = 0; attempt < 7; attempt += 1) {
      last = await callWorker(state, "/auth/login", {
        method: "POST",
        body: { usuario: "admin", password: "incorrecta" }
      });
    }
    assert.equal(last.status, 429);
    assert.match(last.body.message, /Demasiados intentos/);
    await state.sql`DELETE FROM login_rate_limits`;
  });
});
