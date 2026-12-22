import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { callWorker, DATABASE_URL, insertProduct, JWT_SECRET, resetWorkerDb, tokenFor } from "./helpers/db.js";

function normalizeProductBody(body) {
  const clone = structuredClone(body);
  if (clone.product) {
    delete clone.product.id;
    delete clone.product.creado_en;
    delete clone.product.actualizado_en;
  }
  return clone;
}

describe("paridad Fastify vs Worker", () => {
  let state;
  let fastify;
  let adminToken;
  let productId;
  let fastifyProductId;
  let workerProductId;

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

  it("devuelve el mismo JSON y código al crear un producto", async () => {
    const payload = { nombre: "Producto paridad", precio: 1000, costo: 200, cantidad_stock: 3, stock_minimo: 1 };
    const fastifyResponse = await fastify.inject({
      method: "POST",
      url: "/productos",
      headers: { authorization: `Bearer ${adminToken}` },
      payload
    });
    const workerResponse = await callWorker(state, "/productos", { method: "POST", role: "admin", body: payload });

    assert.equal(workerResponse.status, fastifyResponse.statusCode);
    assert.deepEqual(normalizeProductBody(workerResponse.body), normalizeProductBody(fastifyResponse.json()));
    fastifyProductId = fastifyResponse.json().product.id;
    workerProductId = workerResponse.body.product.id;
    assert.ok(fastifyProductId);
    assert.ok(workerProductId);
  });

  it("devuelve el mismo JSON y código al editar un producto", async () => {
    const payload = { nombre: "Producto paridad", precio: 1111, costo: 200, cantidad_stock: 3, stock_minimo: 1 };
    const fastifyResponse = await fastify.inject({
      method: "PUT",
      url: `/productos/${fastifyProductId}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload
    });
    const workerResponse = await callWorker(state, `/productos/${workerProductId}`, { method: "PUT", role: "admin", body: payload });

    assert.equal(workerResponse.status, fastifyResponse.statusCode);
    assert.deepEqual(normalizeProductBody(workerResponse.body), normalizeProductBody(fastifyResponse.json()));
  });

  it("devuelve el mismo JSON y código en una entrada de stock", async () => {
    const payload = { tipo: "entrada", cantidad: 2, nota: "Llegó mercancía" };
    const fastifyResponse = await fastify.inject({
      method: "POST",
      url: `/productos/${fastifyProductId}/movimientos`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload
    });
    const workerResponse = await callWorker(state, `/productos/${workerProductId}/movimientos`, {
      method: "POST",
      role: "admin",
      body: payload
    });

    assert.equal(workerResponse.status, fastifyResponse.statusCode);
    assert.deepEqual(normalizeProductBody(workerResponse.body), normalizeProductBody(fastifyResponse.json()));
  });

  it("devuelve el mismo JSON y código al borrar, listar papelera y restaurar", async () => {
    const fastifyDelete = await fastify.inject({
      method: "DELETE",
      url: `/productos/${fastifyProductId}`,
      headers: { authorization: `Bearer ${adminToken}` }
    });
    const workerDelete = await callWorker(state, `/productos/${workerProductId}`, { method: "DELETE", role: "admin" });
    assert.equal(workerDelete.status, fastifyDelete.statusCode);
    assert.deepEqual(workerDelete.body, fastifyDelete.json());

    const fastifyTrash = await fastify.inject({
      method: "GET",
      url: "/productos/papelera",
      headers: { authorization: `Bearer ${adminToken}` }
    });
    const workerTrash = await callWorker(state, "/productos/papelera", { role: "admin" });
    assert.equal(workerTrash.status, fastifyTrash.statusCode);
    assert.deepEqual(workerTrash.body, fastifyTrash.json());

    const fastifyRestore = await fastify.inject({
      method: "POST",
      url: `/productos/${fastifyProductId}/restaurar`,
      headers: { authorization: `Bearer ${adminToken}` }
    });
    const workerRestore = await callWorker(state, `/productos/${workerProductId}/restaurar`, { method: "POST", role: "admin" });
    assert.equal(workerRestore.status, fastifyRestore.statusCode);
    assert.deepEqual(normalizeProductBody(workerRestore.body), normalizeProductBody(fastifyRestore.json()));
  });
});
