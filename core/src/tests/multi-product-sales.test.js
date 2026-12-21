import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestDb, resetTestDb } from "./helpers/postgres-test-db.js";

describe("multi-product sales", () => {
  let app;
  let pool;
  let tenantId;
  let sellerToken;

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
      payload: { usuario: "vendedor", password: "clave123" }
    });
    sellerToken = login.json().token;
  }, 30000);

  afterAll(async () => {
    if (app) await app.close();
    await closeTestDb();
  });

  async function createProduct(nombre, stock, precio) {
    const { rows } = await pool.query(
      `INSERT INTO productos (tenant_id, nombre, precio_venta, precio_compra, stock, stock_minimo)
       VALUES ($1, $2, $3, 200, $4, 1)
       RETURNING id`,
      [tenantId, nombre, precio, stock]
    );
    return rows[0].id;
  }

  it("creates one sale with several products and updates every stock", async () => {
    const productA = await createProduct("Lapiz", 5, 1000);
    const productB = await createProduct("Cuaderno", 2, 2500);

    const response = await app.inject({
      method: "POST",
      url: "/ventas",
      headers: { authorization: `Bearer ${sellerToken}` },
      payload: {
        productos: [
          { productoId: productA, cantidad: 2 },
          { productoId: productB, cantidad: 1 }
        ]
      }
    });

    expect(response.statusCode).toBe(200);
    expect(Number(response.json().sale.total)).toBe(4500);

    const { rows: details } = await pool.query(
      "SELECT producto_id, cantidad FROM ventas_detalle WHERE tenant_id = $1 ORDER BY cantidad DESC",
      [tenantId]
    );
    expect(details).toHaveLength(2);

    const { rows: products } = await pool.query(
      "SELECT id, stock FROM productos WHERE tenant_id = $1 ORDER BY nombre",
      [tenantId]
    );
    expect(Number(products.find((product) => product.id === productA).stock)).toBe(3);
    expect(Number(products.find((product) => product.id === productB).stock)).toBe(1);
  });

  it("rejects the whole sale when any product lacks stock", async () => {
    const productA = await createProduct("Borrador", 3, 500);
    const productB = await createProduct("Regla", 1, 800);
    const before = await pool.query("SELECT COUNT(*)::INTEGER AS total FROM ventas WHERE tenant_id = $1", [tenantId]);

    const response = await app.inject({
      method: "POST",
      url: "/ventas",
      headers: { authorization: `Bearer ${sellerToken}` },
      payload: {
        productos: [
          { productoId: productA, cantidad: 2 },
          { productoId: productB, cantidad: 5 }
        ]
      }
    });

    expect(response.statusCode).toBe(409);
    const after = await pool.query("SELECT COUNT(*)::INTEGER AS total FROM ventas WHERE tenant_id = $1", [tenantId]);
    expect(after.rows[0].total).toBe(before.rows[0].total);

    const { rows: products } = await pool.query(
      "SELECT id, stock FROM productos WHERE tenant_id = $1 ORDER BY nombre",
      [tenantId]
    );
    expect(Number(products.find((product) => product.id === productA).stock)).toBe(3);
    expect(Number(products.find((product) => product.id === productB).stock)).toBe(1);
  });

  it("rejects the whole sale when a product does not exist", async () => {
    const productA = await createProduct("Colores", 4, 700);
    const before = await pool.query("SELECT COUNT(*)::INTEGER AS total FROM ventas WHERE tenant_id = $1", [tenantId]);

    const response = await app.inject({
      method: "POST",
      url: "/ventas",
      headers: { authorization: `Bearer ${sellerToken}` },
      payload: {
        productos: [
          { productoId: productA, cantidad: 1 },
          { productoId: "00000000-0000-4000-8000-000000000099", cantidad: 1 }
        ]
      }
    });

    expect(response.statusCode).toBe(404);
    const after = await pool.query("SELECT COUNT(*)::INTEGER AS total FROM ventas WHERE tenant_id = $1", [tenantId]);
    expect(after.rows[0].total).toBe(before.rows[0].total);

    const { rows: products } = await pool.query(
      "SELECT stock FROM productos WHERE tenant_id = $1 AND id = $2",
      [tenantId, productA]
    );
    expect(Number(products[0].stock)).toBe(4);
  });
});
