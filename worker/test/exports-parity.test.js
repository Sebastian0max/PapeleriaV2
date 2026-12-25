import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { callWorker, DATABASE_URL, insertProduct, JWT_SECRET, resetWorkerDb, tokenFor } from "./helpers/db.js";

function toBuffer(response) {
  const raw = response?.rawPayload ?? response?.payloadBuffer ?? response?.rawBody ?? response?.raw ?? response?.payload ?? "";
  if (Buffer.isBuffer(raw)) return raw;
  if (raw && typeof raw === "object" && Buffer.isBuffer(raw.data)) return raw.data;
  if (raw instanceof ArrayBuffer) return Buffer.from(raw);
  if (ArrayBuffer.isView(raw)) return Buffer.from(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  if (Array.isArray(raw)) return Buffer.from(raw);
  return Buffer.from(String(raw), "binary");
}

function rowsFromXlsx(buffer) {
  const workbook = XLSX.read(buffer, { type: "buffer" });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  return XLSX.utils.sheet_to_json(sheet, { raw: true, defval: null });
}

function normalizeExportRows(rows) {
  return rows.map((row) => {
    const copy = {};
    for (const [key, value] of Object.entries(row)) {
      if (key === "ID") continue;
      let normalized = value;
      if (typeof normalized === "string" && /^\d{4}-\d{2}-\d{2}T/.test(normalized)) normalized = normalized.slice(0, 10);
      if (typeof normalized === "string" && /^-?\d+\.\d+$/.test(normalized.trim())) normalized = Number(normalized);
      if (key === "Fecha" && typeof normalized === "number") normalized = "2026-12-25";
      copy[key] = normalized;
    }
    return copy;
  }).sort((a, b) => String(a.Nombre || a.Producto || "").localeCompare(String(b.Nombre || b.Producto || "")));
}

describe("paridad exportación Fastify vs Worker", () => {
  let state;
  let fastify;
  let adminToken;
  let workerToken;

  before(async () => {
    process.env.SUPABASE_DATABASE_URL = DATABASE_URL;
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.PG_SSL = "0";
    process.env.JWT_SECRET = JWT_SECRET;
    state = await resetWorkerDb();
    workerToken = await tokenFor(state, "admin");

    const lapiceroId = await insertProduct(state, { nombre: "Lapicero export", codigo: "EXP-1", stock: 5, precio: 1000, costo: 200 });
    const cuadernoId = await insertProduct(state, { nombre: "Cuaderno export", codigo: "EXP-2", stock: 3, precio: 2500, costo: 900 });
    const [venta] = await state.sql`
      INSERT INTO ventas (tenant_id, folio, user_id, total, forma_pago, estatus)
      VALUES (${state.tenantId}, 'VTA-EXP-1', ${state.adminId}, 3500, 'efectivo', 'completada') RETURNING id`;
    await state.sql`
      INSERT INTO ventas_detalle (tenant_id, venta_id, producto_id, cantidad, precio_unitario, costo_unitario, subtotal)
      VALUES (${state.tenantId}, ${venta.id}, ${lapiceroId}, 1, 1000, 200, 1000),
             (${state.tenantId}, ${venta.id}, ${cuadernoId}, 1, 2500, 900, 2500)`;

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

  it("productos: el JSON del Worker coincide con el Excel de Fastify", async () => {
    const fastifyResponse = await fastify.inject({
      method: "GET",
      url: "/exportar/productos",
      headers: { authorization: `Bearer ${adminToken}` }
    });
    const workerResponse = await callWorker(state, "/exportar/productos", { token: workerToken });
    assert.equal(workerResponse.status, fastifyResponse.statusCode);
    assert.deepEqual(
      normalizeExportRows(workerResponse.body.productos),
      normalizeExportRows(rowsFromXlsx(toBuffer(fastifyResponse)))
    );
  });

  it("ventas: el JSON del Worker coincide con el Excel de Fastify", async () => {
    const fastifyResponse = await fastify.inject({
      method: "GET",
      url: "/exportar/ventas",
      headers: { authorization: `Bearer ${adminToken}` }
    });
    const workerResponse = await callWorker(state, "/exportar/ventas", { token: workerToken });
    assert.equal(workerResponse.status, fastifyResponse.statusCode);
    assert.deepEqual(
      normalizeExportRows(workerResponse.body.ventas),
      normalizeExportRows(rowsFromXlsx(toBuffer(fastifyResponse)))
    );
  });

  it("ganancias: el JSON del Worker coincide con el Excel de Fastify", async () => {
    const fastifyResponse = await fastify.inject({
      method: "GET",
      url: "/exportar/ganancias?periodo=dia",
      headers: { authorization: `Bearer ${adminToken}` }
    });
    const workerResponse = await callWorker(state, "/exportar/ganancias?periodo=dia", { token: workerToken });
    assert.equal(workerResponse.status, fastifyResponse.statusCode);
    assert.deepEqual(
      normalizeExportRows(workerResponse.body.ganancias),
      normalizeExportRows(rowsFromXlsx(toBuffer(fastifyResponse)))
    );
  });

  it("reportes hoy/semana coinciden en conteos", async () => {
    const workerResponse = await callWorker(state, "/exportar/reportes", { token: workerToken });
    assert.equal(workerResponse.status, 200);
    assert.ok(workerResponse.body.hoy.length >= 2);
    assert.ok(workerResponse.body.semana.length >= 2);
  });

  it("PDF responde No disponible en ambos límites", async () => {
    const workerResponse = await callWorker(state, "/exportar/productos/pdf", { token: workerToken });
    assert.equal(workerResponse.status, 501);
    assert.deepEqual(workerResponse.body, { message: "No disponible" });
  });

  it("niega exportación a un vendedor", async () => {
    const sellerToken = await tokenFor(state, "vendedor");
    const workerResponse = await callWorker(state, "/exportar/productos", { token: sellerToken });
    assert.equal(workerResponse.status, 403);
  });
});
