import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { callWorker, insertProduct, resetWorkerDb } from "./helpers/db.js";

describe("worker productos y movimientos", () => {
  let state;

  before(async () => {
    state = await resetWorkerDb();
  }, { timeout: 30000 });

  after(async () => {
    await state.sql.end({ timeout: 2 }).catch(() => {});
  });

  it("aplica permisos por rol", async () => {
    const sellerList = await callWorker(state, "/productos", { role: "vendedor" });
    assert.equal(sellerList.status, 200);

    const sellerCreate = await callWorker(state, "/productos", {
      method: "POST",
      role: "vendedor",
      body: { nombre: "No debe crear", precio: 100 }
    });
    assert.equal(sellerCreate.status, 403);

    const noToken = await callWorker(state, "/productos", {});
    assert.equal(noToken.status, 401);
  });

  it("oculta el costo a roles sin reportes_ver", async () => {
    await insertProduct(state, { nombre: "Con costo worker", codigo: "WC-1", stock: 10, precio: 456, costo: 123 });

    const admin = await callWorker(state, "/productos", { role: "admin" });
    assert.equal(admin.status, 200);
    const adminProduct = admin.body.products.find((product) => product.nombre === "Con costo worker");
    assert.equal(adminProduct.costo, 123);

    const seller = await callWorker(state, "/productos", { role: "vendedor" });
    const sellerProduct = seller.body.products.find((product) => product.nombre === "Con costo worker");
    assert.equal(Object.hasOwn(sellerProduct, "costo"), false);
    assert.equal(Object.hasOwn(sellerProduct, "precio_compra"), false);
    assert.equal(sellerProduct.precio, 456);
  });

  it("ordena pocas unidades y agotados con mínimo por defecto 5", async () => {
    await insertProduct(state, { nombre: "Agotado worker", codigo: "WC-A", stock: 0, stockMinimo: 0 });
    await insertProduct(state, { nombre: "Bajo worker", codigo: "WC-B", stock: 3, stockMinimo: 0 });
    await insertProduct(state, { nombre: "Normal worker", codigo: "WC-N", stock: 6, stockMinimo: 0 });

    const response = await callWorker(state, "/productos", { role: "admin" });
    const names = response.body.products.map((product) => product.nombre);
    assert.ok(names.indexOf("Agotado worker") < names.indexOf("Bajo worker"));
    assert.ok(names.indexOf("Bajo worker") < names.indexOf("Normal worker"));
    assert.equal(response.body.outOfStockCount, 1);
    assert.equal(response.body.lowStockCount, 1);
  });

  it("registra reposicion y revierte movimientos sin stock", async () => {
    const productId = await insertProduct(state, { nombre: "Movimiento worker", codigo: "WC-M", stock: 3 });

    const restock = await callWorker(state, `/productos/${productId}/movimientos`, {
      method: "POST",
      role: "admin",
      body: { tipo: "entrada", cantidad: 5, nota: "Llegó mercancía" }
    });
    assert.equal(restock.status, 200);
    assert.equal(restock.body.product.cantidad_stock, 8);

    const movementsBefore = await state.sql`SELECT count(*)::int AS n FROM transactions WHERE tenant_id = ${state.tenantId} AND referencia_id = ${productId}`;
    const failed = await callWorker(state, `/productos/${productId}/movimientos`, {
      method: "POST",
      role: "admin",
      body: { tipo: "salida", cantidad: 99 }
    });
    assert.equal(failed.status, 409);

    const [product] = await state.sql`SELECT stock FROM productos WHERE id = ${productId}`;
    assert.equal(Number(product.stock), 8);
    const movementsAfter = await state.sql`SELECT count(*)::int AS n FROM transactions WHERE tenant_id = ${state.tenantId} AND referencia_id = ${productId}`;
    assert.equal(movementsAfter[0].n, movementsBefore[0].n);
  });

  it("mueve a papelera y restaura", async () => {
    const productId = await insertProduct(state, { nombre: "Papelera worker", codigo: "WC-P", stock: 2 });

    const deleted = await callWorker(state, `/productos/${productId}`, { method: "DELETE", role: "admin" });
    assert.equal(deleted.status, 200);
    assert.equal(deleted.body.trash, true);

    const trash = await callWorker(state, "/productos/papelera", { role: "admin" });
    assert.ok(trash.body.products.some((product) => product.id === productId));

    const restored = await callWorker(state, `/productos/${productId}/restaurar`, { method: "POST", role: "admin" });
    assert.equal(restored.status, 200);
    assert.equal(restored.body.product.activo, 1);
  });
});
