import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { callWorker, DATABASE_URL, insertProduct, JWT_SECRET, resetWorkerDb, tokenFor } from "./helpers/db.js";
import { invalidateCache } from "../../core/src/services/cache.js";

function normalizeSaleBody(body) {
  const clone = structuredClone(body);
  const sale = clone.sale;
  if (sale) {
    delete sale.id;
    delete sale.folio;
    delete sale.created_at;
    delete sale.producto_id;
    for (const detalle of sale.productos || []) delete detalle.producto_id;
  }
  return clone;
}

describe("paridad ventas y transacciones Fastify vs Worker", () => {
  let state;
  let fastify;
  let adminToken;
  let fastifySale;
  let workerSale;
  const ids = {};

  before(async () => {
    process.env.SUPABASE_DATABASE_URL = DATABASE_URL;
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.PG_SSL = "0";
    process.env.JWT_SECRET = JWT_SECRET;
    state = await resetWorkerDb();

    ids.fA = await insertProduct(state, { nombre: "Venta A", codigo: "SV-F-A", stock: 10, precio: 100, costo: 10 });
    ids.fB = await insertProduct(state, { nombre: "Venta B", codigo: "SV-F-B", stock: 10, precio: 200, costo: 20 });
    ids.wA = await insertProduct(state, { nombre: "Venta A", codigo: "SV-W-A", stock: 10, precio: 100, costo: 10 });
    ids.wB = await insertProduct(state, { nombre: "Venta B", codigo: "SV-W-B", stock: 10, precio: 200, costo: 20 });
    ids.fErr = await insertProduct(state, { nombre: "Lapicero error", codigo: "SV-F-E", stock: 1, precio: 100, costo: 10 });
    ids.wErr = await insertProduct(state, { nombre: "Lapicero error", codigo: "SV-W-E", stock: 1, precio: 100, costo: 10 });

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

  it("crea ventas de varios productos con el mismo JSON normalizado", async () => {
    const payloadFor = (a, b) => ({
      productos: [
        { productoId: a, cantidad: 2 },
        { productoId: b, cantidad: 1 }
      ]
    });
    const fastifyResponse = await fastify.inject({
      method: "POST",
      url: "/ventas",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: payloadFor(ids.fA, ids.fB)
    });
    const workerResponse = await callWorker(state, "/ventas", {
      method: "POST",
      role: "admin",
      body: payloadFor(ids.wA, ids.wB)
    });

    assert.equal(workerResponse.status, fastifyResponse.statusCode);
    assert.deepEqual(normalizeSaleBody(workerResponse.body), normalizeSaleBody(fastifyResponse.json()));
    fastifySale = fastifyResponse.json().sale;
    workerSale = workerResponse.body.sale;
    assert.equal(Number(fastifySale.total), 400);
    assert.equal(fastifySale.productos.length, 2);
  });

  it("lista ventas de hoy con detalles igual en ambos backends", async () => {
    invalidateCache(state.tenantId);
    const fastifyResponse = await fastify.inject({
      method: "GET",
      url: "/ventas",
      headers: { authorization: `Bearer ${adminToken}` }
    });
    const workerResponse = await callWorker(state, "/ventas", { role: "admin" });

    assert.equal(workerResponse.status, fastifyResponse.statusCode);
    assert.deepEqual(workerResponse.body, fastifyResponse.json());
    const found = workerResponse.body.sales.find((sale) => sale.folio === workerSale.folio);
    assert.equal(found.detalles.length, 2);
  });

  it("anula y restaura ventas con el mismo código y JSON", async () => {
    const fastifyDelete = await fastify.inject({
      method: "DELETE",
      url: `/ventas/${fastifySale.id}`,
      headers: { authorization: `Bearer ${adminToken}` }
    });
    const workerDelete = await callWorker(state, `/ventas/${workerSale.id}`, { method: "DELETE", role: "admin" });
    assert.equal(workerDelete.status, fastifyDelete.statusCode);
    assert.deepEqual(workerDelete.body, fastifyDelete.json());

    invalidateCache(state.tenantId);
    const fastifyList = await fastify.inject({
      method: "GET",
      url: "/ventas",
      headers: { authorization: `Bearer ${adminToken}` }
    });
    const workerList = await callWorker(state, "/ventas", { role: "admin" });
    assert.deepEqual(workerList.body, fastifyList.json());
    assert.equal(workerList.body.sales.some((sale) => sale.folio === workerSale.folio), false);

    const fastifyTxs = await state.sql`SELECT id FROM transactions WHERE tenant_id = ${state.tenantId} AND descripcion = ${`Venta ${fastifySale.folio}`} ORDER BY created_at, id`;
    const workerTxs = await state.sql`SELECT id FROM transactions WHERE tenant_id = ${state.tenantId} AND descripcion = ${`Venta ${workerSale.folio}`} ORDER BY created_at, id`;
    assert.equal(fastifyTxs.length, 2);
    assert.equal(workerTxs.length, 2);

    for (const tx of fastifyTxs) {
      const restored = await fastify.inject({
        method: "POST",
        url: `/transacciones/${tx.id}/restaurar`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { password: "clave123" }
      });
      assert.equal(restored.statusCode, 200);
      assert.deepEqual(restored.json(), { restored: true });
    }
    for (const tx of workerTxs) {
      const restored = await callWorker(state, `/transacciones/${tx.id}/restaurar`, {
        method: "POST",
        role: "admin",
        body: { password: "clave123" }
      });
      assert.equal(restored.status, 200);
      assert.deepEqual(restored.body, { restored: true });
    }

    invalidateCache(state.tenantId);
    const finalFastify = await fastify.inject({
      method: "GET",
      url: "/ventas",
      headers: { authorization: `Bearer ${adminToken}` }
    });
    const finalWorker = await callWorker(state, "/ventas", { role: "admin" });
    assert.deepEqual(finalWorker.body, finalFastify.json());
    assert.ok(finalWorker.body.sales.some((sale) => sale.folio === workerSale.folio));
  });

  it("devuelve los mismos errores sin stock y con producto inexistente", async () => {
    const noStockPayload = (id) => ({ productos: [{ productoId: id, cantidad: 99 }] });
    const fastifyNoStock = await fastify.inject({
      method: "POST",
      url: "/ventas",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: noStockPayload(ids.fErr)
    });
    const workerNoStock = await callWorker(state, "/ventas", {
      method: "POST",
      role: "admin",
      body: noStockPayload(ids.wErr)
    });
    assert.equal(workerNoStock.status, fastifyNoStock.statusCode);
    assert.deepEqual(workerNoStock.body, fastifyNoStock.json());

    const missing = "00000000-0000-4000-8000-000000000099";
    const missingPayload = (id) => ({
      productos: [
        { productoId: id, cantidad: 1 },
        { productoId: missing, cantidad: 1 }
      ]
    });
    const fastifyMissing = await fastify.inject({
      method: "POST",
      url: "/ventas",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: missingPayload(ids.fErr)
    });
    const workerMissing = await callWorker(state, "/ventas", {
      method: "POST",
      role: "admin",
      body: missingPayload(ids.wErr)
    });
    assert.equal(workerMissing.status, fastifyMissing.statusCode);
    assert.deepEqual(workerMissing.body, fastifyMissing.json());
  });

  it("mide una venta de 10 productos en el Worker", async () => {
    const productIds = [];
    for (let index = 1; index <= 10; index += 1) {
      productIds.push(await insertProduct(state, { nombre: `Diez ${index}`, codigo: `SV-10-${index}`, stock: 10, precio: 100, costo: 10 }));
    }
    const started = performance.now();
    const response = await callWorker(state, "/ventas", {
      method: "POST",
      role: "vendedor",
      body: { productos: productIds.map((id) => ({ productoId: id, cantidad: 1 })) }
    });
    const wallMs = Math.round((performance.now() - started) * 10) / 10;
    console.log(`sale-10 worker wallMs=${wallMs} txQueries=5 items=${response.body.sale?.productos?.length}`);

    assert.equal(response.status, 200);
    assert.equal(response.body.sale.productos.length, 10);
    const [first] = await state.sql`SELECT stock FROM productos WHERE id = ${productIds[0]}`;
    assert.equal(Number(first.stock), 9);
  });
});
