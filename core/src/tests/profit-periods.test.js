import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestDb, resetTestDb } from "./helpers/postgres-test-db.js";

describe("profit report periods", () => {
  let app;
  let pool;
  let tenantId;
  let adminToken;

  beforeAll(async () => {
    const state = await resetTestDb();
    pool = state.pool;
    tenantId = state.tenantId;
    const { buildApp } = await import("../app.js");
    app = buildApp();
    await app.ready();

    const login = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { usuario: "admin", password: "clave123" }
    });
    expect(login.statusCode).toBe(200);
    adminToken = login.json().token;
  }, 30000);

  afterAll(async () => {
    if (app) await app.close();
    await closeTestDb();
  });

  it("filters profits by day, current week and current month", async () => {
    const { rows: products } = await pool.query(
      `INSERT INTO productos (tenant_id, codigo, nombre, precio_compra, precio_venta, stock, stock_minimo)
       VALUES ($1, 'PERIODO-1', 'Periodo', 100, 1000, 100, 1)
       RETURNING id`,
      [tenantId]
    );
    const productId = products[0].id;

    const createdAt = [
      "NOW()",
      "DATE_TRUNC('day', NOW() AT TIME ZONE 'America/Bogota') AT TIME ZONE 'America/Bogota'",
      "DATE_TRUNC('day', NOW() AT TIME ZONE 'America/Bogota') AT TIME ZONE 'America/Bogota' - INTERVAL '1 minute'",
      "DATE_TRUNC('week', NOW() AT TIME ZONE 'America/Bogota') AT TIME ZONE 'America/Bogota' - INTERVAL '1 minute'",
      "DATE_TRUNC('month', NOW() AT TIME ZONE 'America/Bogota') AT TIME ZONE 'America/Bogota' - INTERVAL '1 minute'"
    ];
    for (const [index, expression] of createdAt.entries()) {
      const folio = `VTA-PERIODO-${index}-${Date.now()}`;
      const { rows: ventas } = await pool.query(
        `INSERT INTO ventas (tenant_id, folio, total, forma_pago, estatus, created_at)
         VALUES ($1, $2, 1000, 'efectivo', 'completada', ${expression})
         RETURNING id`,
        [tenantId, folio]
      );
      await pool.query(
        `INSERT INTO ventas_detalle (tenant_id, venta_id, producto_id, cantidad, precio_unitario, costo_unitario, subtotal)
         VALUES ($1, $2, $3, 1, 1000, 100, 1000)`,
        [tenantId, ventas[0].id, productId]
      );
    }

    const report = async (periodo) => {
      const response = await app.inject({
        method: "GET",
        url: `/reportes/ganancias?periodo=${periodo}`,
        headers: { authorization: `Bearer ${adminToken}` }
      });
      expect(response.statusCode).toBe(200);
      return response.json();
    };

    const { rows: expectedRows } = await pool.query(
      `SELECT
         COUNT(*) FILTER (WHERE created_at AT TIME ZONE 'America/Bogota' >= DATE_TRUNC('day', NOW() AT TIME ZONE 'America/Bogota'))::INTEGER AS dia,
         COUNT(*) FILTER (WHERE created_at AT TIME ZONE 'America/Bogota' >= DATE_TRUNC('week', NOW() AT TIME ZONE 'America/Bogota'))::INTEGER AS semana,
         COUNT(*) FILTER (WHERE created_at AT TIME ZONE 'America/Bogota' >= DATE_TRUNC('month', NOW() AT TIME ZONE 'America/Bogota'))::INTEGER AS mes
       FROM ventas WHERE tenant_id = $1`,
      [tenantId]
    );
    const expected = expectedRows[0];
    expect((await report("dia")).totalGanancia).toBe(expected.dia * 900);
    expect((await report("semana")).totalGanancia).toBe(expected.semana * 900);
    expect((await report("mes")).totalGanancia).toBe(expected.mes * 900);

    const evolution = await app.inject({
      method: "GET",
      url: "/reportes/ganancias/evolucion?periodo=dia",
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(evolution.statusCode).toBe(200);
    expect(evolution.json()).toHaveLength(1);
  });
});
