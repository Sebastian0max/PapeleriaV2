import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { callWorker, DATABASE_URL, insertProduct, JWT_SECRET, resetWorkerDb, tokenFor } from "./helpers/db.js";

describe("paridad Fastify vs Worker", () => {
  let state;
  let fastify;
  let adminToken;
  let productId;

  before(async () => {
    process.env.SUPABASE_DATABASE_URL = DATABASE_URL;
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.PG_SSL = "0";
    process.env.JWT_SECRET = JWT_SECRET;
    state = await resetWorkerDb();
    productId = await insertProduct(state, { nombre: "Lapicero paridad", codigo: "PAR-1", stock: 4, precio: 1000, costo: 200 });

    const { buildApp } = await import("../../core/src/app.js");
    fastify = buildApp();
    await fastify.ready();
    const login = await fastify.inject({
      method: "POST",
      url: "/auth/login",
      payload: { usuario: "admin", password: "clave123" }
    });
    assert.equal(login.statusCode, 200);
    adminToken = login.json().token;
  }, { timeout: 30000 });

  after(async () => {
    if (fastify) await fastify.close();
    const { closePool } = await import("../../core/src/db/postgres-connection.js");
    await closePool().catch(() => {});
    await state.sql.end({ timeout: 2 }).catch(() => {});
  });

  it("devuelve el mismo JSON y código en GET /productos", async () => {
    const fastifyResponse = await fastify.inject({
      method: "GET",
      url: "/productos",
      headers: { authorization: `Bearer ${adminToken}` }
    });
    const workerResponse = await callWorker(state, "/productos", { role: "admin" });

    assert.equal(workerResponse.status, fastifyResponse.statusCode);
    assert.deepEqual(Object.keys(workerResponse.body).sort(), Object.keys(fastifyResponse.json()).sort());
    assert.deepEqual(workerResponse.body, fastifyResponse.json());
  });

  it("devuelve el mismo JSON y código en un movimiento sin stock", async () => {
    const workerToken = await tokenFor(state, "admin");
    const fastifyResponse = await fastify.inject({
      method: "POST",
      url: `/productos/${productId}/movimientos`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { tipo: "salida", cantidad: 99 }
    });
    const workerResponse = await callWorker(state, `/productos/${productId}/movimientos`, {
      method: "POST",
      token: workerToken,
      body: { tipo: "salida", cantidad: 99 }
    });

    assert.equal(workerResponse.status, fastifyResponse.statusCode);
    assert.deepEqual(workerResponse.body, fastifyResponse.json());
  });
});
