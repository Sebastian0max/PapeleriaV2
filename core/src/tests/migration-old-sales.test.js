import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestDb, resetRawTestDb } from "./helpers/postgres-test-db.js";
import { runMigrationIfNeeded } from "../db/postgres-migrate.js";
import { schemaSQL } from "../db/postgres-schema.js";

describe("migration over a database with old sales", () => {
  let app;
  let pool;
  let adminToken;

  beforeAll(async () => {
    process.env.DEFAULT_ADMIN_PASSWORD = "clave123";
    pool = await resetRawTestDb();
    await pool.query(schemaSQL);
    await pool.query("ALTER TABLE ventas_detalle DROP COLUMN IF EXISTS costo_unitario");

    const { rows: tenants } = await pool.query(
      `INSERT INTO tenants (subdomain, nombre) VALUES ('app', 'Papelería Vieja') RETURNING id`
    );
    const tenantId = tenants[0].id;

    const { rows: products } = await pool.query(
      `INSERT INTO productos (tenant_id, codigo, nombre, precio_compra, precio_venta, stock, stock_minimo)
       VALUES ($1, 'VIEJO-1', 'Producto viejo', 300, 1000, 9, 1)
       RETURNING id`,
      [tenantId]
    );

    const { rows: ventas } = await pool.query(
      `INSERT INTO ventas (tenant_id, folio, total, forma_pago, estatus)
       VALUES ($1, 'VTA-VIEJA-1', 1000, 'efectivo', 'completada')
       RETURNING id`,
      [tenantId]
    );

    await pool.query(
      `INSERT INTO ventas_detalle (tenant_id, venta_id, producto_id, cantidad, precio_unitario, subtotal)
       VALUES ($1, $2, $3, 1, 1000, 1000)`,
      [tenantId, ventas[0].id, products[0].id]
    );

    await runMigrationIfNeeded();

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
    delete process.env.DEFAULT_ADMIN_PASSWORD;
    await closeTestDb();
  });

  it("preserves old sales, adds costo_unitario and estimates profit with current cost", async () => {
    const { rows: counts } = await pool.query(
      `SELECT
         (SELECT COUNT(*)::INTEGER FROM ventas) AS ventas,
         (SELECT COUNT(*)::INTEGER FROM ventas_detalle) AS detalles,
         (SELECT COUNT(*)::INTEGER FROM productos WHERE codigo = 'VIEJO-1') AS productos`
    );
    expect(counts[0]).toEqual({ ventas: 1, detalles: 1, productos: 1 });

    const { rows: columns } = await pool.query(
      `SELECT column_name FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'ventas_detalle' AND column_name = 'costo_unitario'`
    );
    expect(columns).toHaveLength(1);

    const { rows: detalles } = await pool.query(
      `SELECT precio_unitario, costo_unitario, subtotal FROM ventas_detalle`
    );
    expect(Number(detalles[0].precio_unitario)).toBe(1000);
    expect(Number(detalles[0].costo_unitario)).toBe(0);
    expect(Number(detalles[0].subtotal)).toBe(1000);

    const report = await app.inject({
      method: "GET",
      url: "/reportes/ganancias?periodo=dia",
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(report.statusCode).toBe(200);
    expect(report.json().totalGanancia).toBe(700);
    expect(report.json().costosEstimados).toBe(true);

    const frontend = readFileSync(new URL("../../../frontend/src/main.jsx", import.meta.url), "utf8");
    expect(frontend).toContain("puede estar estimada");
  });
});
