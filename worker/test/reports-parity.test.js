import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { callWorker, DATABASE_URL, insertProduct, JWT_SECRET, resetWorkerDb } from "./helpers/db.js";
import { invalidateCache } from "../../core/src/services/cache.js";

const LOCAL = "AT TIME ZONE 'America/Bogota'";
const DAY_START = `DATE_TRUNC('day', NOW() ${LOCAL})`;
const WEEK_START = `DATE_TRUNC('week', NOW() ${LOCAL})`;
const MONTH_START = `DATE_TRUNC('month', NOW() ${LOCAL})`;

function sortTopLists(body) {
  const clone = structuredClone(body);
  for (const key of ["ventasDia", "ventasSemana", "ventasMes"]) {
    if (Array.isArray(clone[key]?.top)) {
      clone[key].top = [...clone[key].top].sort((a, b) => String(a.nombre).localeCompare(String(b.nombre)));
    }
  }
  return clone;
}

describe("paridad reportes Fastify vs Worker", () => {
  let state;
  let fastify;
  let adminToken;

  before(async () => {
    process.env.SUPABASE_DATABASE_URL = DATABASE_URL;
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.PG_SSL = "0";
    process.env.JWT_SECRET = JWT_SECRET;
    state = await resetWorkerDb();

    const periodProductId = await insertProduct(state, { nombre: "Periodo worker", codigo: "REP-P", stock: 100, stockMinimo: 1, precio: 1000, costo: 100 });
    const oldProductId = await insertProduct(state, { nombre: "Costo viejo worker", codigo: "REP-V", stock: 10, stockMinimo: 1, precio: 500, costo: 300 });
    await insertProduct(state, { nombre: "Agotado reporte", codigo: "REP-A", stock: 0, stockMinimo: 0, precio: 100, costo: 10 });
    await insertProduct(state, { nombre: "Bajo reporte", codigo: "REP-B", stock: 3, stockMinimo: 0, precio: 100, costo: 10 });
    await insertProduct(state, { nombre: "Normal reporte", codigo: "REP-N", stock: 6, stockMinimo: 0, precio: 100, costo: 10 });

    const bogota = (expr) => `${expr} AT TIME ZONE 'America/Bogota'`;
    const expressions = [
      "NOW()",
      `${bogota(DAY_START)}`,
      `${bogota(DAY_START)} - INTERVAL '1 minute'`,
      `${bogota(WEEK_START)} - INTERVAL '1 minute'`,
      `${bogota(MONTH_START)} - INTERVAL '1 minute'`
    ];
    for (const [index, expression] of expressions.entries()) {
      const [venta] = await state.sql.unsafe(
        `INSERT INTO ventas (tenant_id, folio, total, forma_pago, estatus, created_at)
         VALUES ($1, $2, 1000, 'efectivo', 'completada', ${expression})
         RETURNING id`,
        [state.tenantId, `VTA-REP-${index}-${Date.now()}`]
      );
      await state.sql`
        INSERT INTO ventas_detalle (tenant_id, venta_id, producto_id, cantidad, precio_unitario, costo_unitario, subtotal)
        VALUES (${state.tenantId}, ${venta.id}, ${periodProductId}, 1, 1000, 100, 1000)`;
    }

    const [oldVenta] = await state.sql`
      INSERT INTO ventas (tenant_id, folio, total, forma_pago, estatus)
      VALUES (${state.tenantId}, ${`VTA-REP-VIEJA-${Date.now()}`}, 1500, 'efectivo', 'completada')
      RETURNING id`;
    await state.sql`
      INSERT INTO ventas_detalle (tenant_id, venta_id, producto_id, cantidad, precio_unitario, costo_unitario, subtotal)
      VALUES (${state.tenantId}, ${oldVenta.id}, ${oldProductId}, 3, 500, 0, 1500)`;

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

  async function fastifyGet(path) {
    invalidateCache(state.tenantId);
    return fastify.inject({
      method: "GET",
      url: path,
      headers: { authorization: `Bearer ${adminToken}` }
    });
  }

  it("devuelve el mismo stock con límites de Bogotá", async () => {
    const fastifyResponse = await fastifyGet("/reportes/stock");
    const workerResponse = await callWorker(state, "/reportes/stock", { role: "admin" });

    assert.equal(workerResponse.status, fastifyResponse.statusCode);
    assert.deepEqual(sortTopLists(workerResponse.body), sortTopLists(fastifyResponse.json()));
    assert.ok(workerResponse.body.bajoStock.some((product) => product.nombre === "Bajo reporte"));
    assert.ok(workerResponse.body.agotados.some((product) => product.nombre === "Agotado reporte"));
  });

  it("devuelve las mismas ganancias por periodo sin depender del día de la semana", async () => {
    const profitExpr = "vd.subtotal - (vd.cantidad * COALESCE(NULLIF(vd.costo_unitario, 0), p.precio_compra))";
    const costExpr = "(vd.cantidad * COALESCE(NULLIF(vd.costo_unitario, 0), p.precio_compra))";
    const [expected] = await state.sql.unsafe(
      `SELECT
         COALESCE(SUM(${profitExpr}) FILTER (WHERE v.created_at ${LOCAL} >= ${DAY_START}), 0)::NUMERIC(14,2) AS dia,
         COALESCE(SUM(${profitExpr}) FILTER (WHERE v.created_at ${LOCAL} >= ${WEEK_START}), 0)::NUMERIC(14,2) AS semana,
         COALESCE(SUM(${profitExpr}) FILTER (WHERE v.created_at ${LOCAL} >= ${MONTH_START}), 0)::NUMERIC(14,2) AS mes,
         COALESCE(SUM(${costExpr}) FILTER (WHERE v.created_at ${LOCAL} >= ${DAY_START}), 0)::NUMERIC(14,2) AS costo_dia,
         COALESCE(SUM(${costExpr}) FILTER (WHERE v.created_at ${LOCAL} >= ${WEEK_START}), 0)::NUMERIC(14,2) AS costo_semana,
         COALESCE(SUM(${costExpr}) FILTER (WHERE v.created_at ${LOCAL} >= ${MONTH_START}), 0)::NUMERIC(14,2) AS costo_mes
       FROM ventas_detalle vd
       JOIN productos p ON p.id = vd.producto_id
       JOIN ventas v ON v.id = vd.venta_id
       WHERE vd.tenant_id = $1 AND v.estatus = 'completada'`,
      [state.tenantId]
    );

    for (const periodo of ["dia", "semana", "mes"]) {
      const fastifyResponse = await fastifyGet(`/reportes/ganancias?periodo=${periodo}`);
      const workerResponse = await callWorker(state, `/reportes/ganancias?periodo=${periodo}`, { role: "admin" });
      assert.equal(workerResponse.status, fastifyResponse.statusCode);
      assert.deepEqual(workerResponse.body, fastifyResponse.json());
      assert.equal(workerResponse.body.totalGanancia, Number(expected[periodo]));
      assert.equal(workerResponse.body.totalCosto, Number(expected[`costo_${periodo}`]));
      assert.equal(workerResponse.body.totalIngresos - workerResponse.body.totalCosto, workerResponse.body.totalGanancia);
    }

    const dia = await callWorker(state, "/reportes/ganancias?periodo=dia", { role: "admin" });
    assert.equal(dia.body.costosEstimados, true);
  });

  it("devuelve la misma evolución diaria del periodo", async () => {
    for (const periodo of ["dia", "semana", "mes"]) {
      const fastifyResponse = await fastifyGet(`/reportes/ganancias/evolucion?periodo=${periodo}`);
      const workerResponse = await callWorker(state, `/reportes/ganancias/evolucion?periodo=${periodo}`, { role: "admin" });
      assert.equal(workerResponse.status, fastifyResponse.statusCode);
      assert.deepEqual(workerResponse.body, fastifyResponse.json());
    }
  });

  it("niega reportes a un vendedor", async () => {
    const workerResponse = await callWorker(state, "/reportes/stock", { role: "vendedor" });
    assert.equal(workerResponse.status, 403);
  });
});
