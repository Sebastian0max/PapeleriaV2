import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestDb, resetTestDb } from "./helpers/postgres-test-db.js";

describe("sale cancellation and restore", () => {
  let app;
  let pool;
  let tenantId;
  let adminToken;
  let sellerToken;

  beforeAll(async () => {
    const state = await resetTestDb();
    pool = state.pool;
    tenantId = state.tenantId;
    const { buildApp } = await import("../app.js");
    app = buildApp();
    await app.ready();

    for (const [usuario, password] of [["admin", "clave123"], ["vendedor", "clave123"]]) {
      const login = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { usuario, password }
      });
      expect(login.statusCode).toBe(200);
      if (usuario === "admin") adminToken = login.json().token;
      else sellerToken = login.json().token;
    }
  }, 30000);

  afterAll(async () => {
    if (app) await app.close();
    await closeTestDb();
  });

  it("restores a cancelled multi-product sale only after every item is restored", async () => {
    const { rows: products } = await pool.query(
      `INSERT INTO productos (tenant_id, codigo, nombre, precio_compra, precio_venta, stock, stock_minimo)
       VALUES
         ($1, 'REST-A', 'Resto A', 2, 10, 5, 1),
         ($1, 'REST-B', 'Resto B', 3, 20, 5, 1)
       RETURNING id, codigo`,
      [tenantId]
    );
    const productA = products.find((product) => product.codigo === "REST-A").id;
    const productB = products.find((product) => product.codigo === "REST-B").id;

    const saleResponse = await app.inject({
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
    expect(saleResponse.statusCode).toBe(200);
    const folio = saleResponse.json().sale.folio;

    const sales = await app.inject({
      method: "GET",
      url: "/ventas",
      headers: { authorization: `Bearer ${adminToken}` }
    });
    const sale = sales.json().sales.find((item) => item.folio === folio);
    expect(sale).toBeTruthy();

    const cancelled = await app.inject({
      method: "DELETE",
      url: `/ventas/${sale.id}`,
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(cancelled.statusCode).toBe(200);

    const { rows: transactions } = await pool.query(
      `SELECT id, referencia_id, monto FROM transactions
       WHERE tenant_id = $1 AND descripcion = $2 ORDER BY created_at, id`,
      [tenantId, `Venta ${folio}`]
    );
    expect(transactions).toHaveLength(2);

    const denied = await app.inject({
      method: "POST",
      url: `/transacciones/${transactions[0].id}/restaurar`,
      headers: { authorization: `Bearer ${sellerToken}` },
      payload: { password: "clave123" }
    });
    expect(denied.statusCode).toBe(403);

    const afterCancel = await app.inject({
      method: "GET",
      url: "/ventas",
      headers: { authorization: `Bearer ${adminToken}` }
    });
    expect(afterCancel.json().sales.some((item) => item.folio === folio)).toBe(false);

    for (const [index, transaction] of transactions.entries()) {
      const restored = await app.inject({
        method: "POST",
        url: `/transacciones/${transaction.id}/restaurar`,
        headers: { authorization: `Bearer ${adminToken}` },
        payload: { password: "clave123" }
      });
      expect(restored.statusCode).toBe(200);

      const currentSales = await app.inject({
        method: "GET",
        url: "/ventas",
        headers: { authorization: `Bearer ${adminToken}` }
      });
      expect(currentSales.json().sales.some((item) => item.folio === folio)).toBe(index === transactions.length - 1);
    }

    const { rows: stocks } = await pool.query(
      `SELECT codigo, stock FROM productos WHERE tenant_id = $1 AND codigo IN ('REST-A', 'REST-B')`,
      [tenantId]
    );
    expect(Number(stocks.find((product) => product.codigo === "REST-A").stock)).toBe(3);
    expect(Number(stocks.find((product) => product.codigo === "REST-B").stock)).toBe(4);
  });
});
