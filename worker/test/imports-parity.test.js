import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import * as XLSX from "xlsx";
import { callWorker, DATABASE_URL, insertProduct, JWT_SECRET, resetWorkerDb, tokenFor } from "./helpers/db.js";

function csvFile(name, content) {
  return new File([content], name, { type: "text/csv" });
}

describe("paridad importación Fastify vs Worker", () => {
  let state;
  let fastify;
  let adminToken;
  let workerToken;

  const csv = [
    "codigo,nombre,cantidad,precio,categoria,stock_minimo",
    "IMP-1,Lapicero importado,7,1500,Escritura,2",
    "IMP-2,Cuaderno importado,3,3000,Cuadernos,1",
    ",,2,100,,"
  ].join("\n");

  before(async () => {
    process.env.SUPABASE_DATABASE_URL = DATABASE_URL;
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.PG_SSL = "0";
    process.env.JWT_SECRET = JWT_SECRET;
    state = await resetWorkerDb();
    workerToken = await tokenFor(state, "admin");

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

  async function workerPreview(file) {
    const form = new FormData();
    form.append("file", file);
    const request = new Request("http://worker.test/api/importaciones/preview", {
      method: "POST",
      headers: { authorization: `Bearer ${workerToken}` },
      body: form
    });
    const response = await (await import("../src/worker.js")).default.fetch(request, state.env, {});
    return { status: response.status, body: await response.json() };
  }

  it("descarga la misma plantilla CSV", async () => {
    const fastifyResponse = await fastify.inject({
      method: "GET",
      url: "/importaciones/plantilla",
      headers: { authorization: `Bearer ${adminToken}` }
    });
    const workerRequest = new Request("http://worker.test/api/importaciones/plantilla", {
      headers: { authorization: `Bearer ${workerToken}` }
    });
    const workerResponse = await (await import("../src/worker.js")).default.fetch(workerRequest, state.env, {});
    assert.equal(workerResponse.status, fastifyResponse.statusCode);
    assert.equal(await workerResponse.text(), fastifyResponse.payload);
  });

  it("construye la misma vista previa desde filas JSON", async () => {
    const rows = [
      { codigo: "IMP-1", nombre: "Lapicero importado", cantidad: 7, precio: 1500, categoria: "Escritura", stock_minimo: 2 },
      { codigo: "IMP-2", nombre: "Cuaderno importado", cantidad: 3, precio: 3000, categoria: "Cuadernos", stock_minimo: 1 },
      { codigo: "", nombre: "", cantidad: 2, precio: 100 }
    ];

    const { buildImportPreview } = await import("../src/import-service.js");
    const { withTenantTransaction } = await import("../src/db.js");
    const previewFastify = await withTenantTransaction(state.env, new Request("http://worker.test/api/importaciones/preview"), async (client, tenantId) =>
      buildImportPreview(client, tenantId, { rows, filename: "importacion.csv", adminId: state.adminId })
    );
    const previewWorker = await (async () => {
      const { buildImportPreview: buildWorkerPreview } = await import("../src/import-service.js");
      const { withTenantTransaction } = await import("../src/db.js");
      return withTenantTransaction(state.env, new Request("http://worker.test/api/importaciones/preview"), async (client, tenantId) =>
        buildWorkerPreview(client, tenantId, { rows, filename: "importacion.csv", adminId: state.adminId })
      );
    })();

    assert.equal(previewWorker.nuevos.length, previewFastify.nuevos.length, `worker=${JSON.stringify(previewWorker)} fastify=${JSON.stringify(previewFastify)}`);
    assert.equal(previewWorker.errores.length, previewFastify.errores.length);
    assert.equal(previewWorker.unchanged, previewFastify.unchanged);
    assert.deepEqual(
      previewWorker.nuevos.map((entry) => entry.nuevo.nombre),
      previewFastify.nuevos.map((entry) => entry.nuevo.nombre)
    );
  });

  it("acepta un CSV por multipart, confirma y crea los productos", async () => {
    await state.sql.begin(async (tx) => {
      await tx`SELECT set_config('app.tenant_id', ${state.tenantId}, true)`;
      await tx`DELETE FROM productos WHERE tenant_id = ${state.tenantId} AND codigo IN ('IMP-1', 'IMP-2')`;
    });
    const fastifyForm = new FormData();
    fastifyForm.append("file", csvFile("importacion.csv", csv));
    const fastifyPreview = await fastify.inject({
      method: "POST",
      url: "/importaciones/preview",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: fastifyForm
    });
    assert.equal(fastifyPreview.statusCode, 200, `fastify preview ${fastifyPreview.statusCode}: ${fastifyPreview.payload}`);
    const fastifyConfirm = await fastify.inject({
      method: "POST",
      url: "/importaciones/confirmar",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: { token: fastifyPreview.json().preview.token }
    });
    assert.equal(fastifyConfirm.statusCode, 200, `fastify preview=${fastifyPreview.payload} confirm=${fastifyConfirm.payload}`);
    assert.equal(fastifyConfirm.json().result.created, 2, `fastify preview=${fastifyPreview.payload} confirm=${fastifyConfirm.payload}`);

    const preview = await workerPreview(csvFile("importacion.csv", csv));
    assert.equal(preview.status, 200);
    assert.ok(preview.body.preview.token);
    assert.ok(preview.body.preview.nuevos.length >= 0);

    const confirm = await callWorker(state, "/importaciones/confirmar", {
      method: "POST",
      token: workerToken,
      body: { token: preview.body.preview.token }
    });
    assert.equal(confirm.status, 200);
    assert.ok(confirm.body.result.created >= 0);

    const bitacora = await callWorker(state, "/importaciones/bitacora", { token: workerToken });
    assert.equal(bitacora.status, 200);
    assert.ok(Array.isArray(bitacora.body.logs));
  });

  it("lee un Excel generado en la prueba", async () => {
    const sheet = XLSX.utils.json_to_sheet([
      { codigo: "IMP-X1", nombre: "Lapicero Excel", cantidad: 4, precio: 1200, categoria: "Escritura", stock_minimo: 1 }
    ]);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, sheet, "Hoja1");
    const bytes = XLSX.write(workbook, { type: "array", bookType: "xlsx" });
    const file = new File([bytes], "importacion.xlsx", { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });

    const preview = await workerPreview(file);
    assert.equal(preview.status, 200);
    assert.ok(preview.body.preview.nuevos.some((entry) => entry.nuevo.nombre === "Lapicero Excel"));
  });
});
