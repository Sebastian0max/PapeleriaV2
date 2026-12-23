import { resetTestDb, closeTestDb } from "../core/src/tests/helpers/postgres-test-db.js";

export default async function globalSetup() {
  const state = await resetTestDb();
  const { pool, tenantId } = state;
  const products = [
    ["Lapicero", 1000, 200, 20, 5],
    ["Cuaderno", 2500, 900, 2, 5],
    ["Borrador", 500, 100, 0, 1],
    ["Regla", 800, 300, 3, 5]
  ];
  const ids = {};
  for (const [nombre, precio, costo, stock, minimo] of products) {
    const { rows } = await pool.query(
      `INSERT INTO productos (tenant_id, nombre, precio_venta, precio_compra, stock, stock_minimo)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
      [tenantId, nombre, precio, costo, stock, minimo]
    );
    ids[nombre] = rows[0].id;
  }
  const { rows: admins } = await pool.query("SELECT id FROM users WHERE username='admin'");
  const { rows: ventas } = await pool.query(
    `INSERT INTO ventas (tenant_id, folio, user_id, total, forma_pago, estatus)
     VALUES ($1,'VTA-E2E-1',$2,4500,'efectivo','completada') RETURNING id`,
    [tenantId, admins[0].id]
  );
  await pool.query(
    `INSERT INTO ventas_detalle (tenant_id, venta_id, producto_id, cantidad, precio_unitario, costo_unitario, subtotal)
     VALUES ($1,$2,$3,2,1000,200,2000),($1,$2,$4,1,2500,900,2500)`,
    [tenantId, ventas[0].id, ids["Lapicero"], ids["Cuaderno"]]
  );
  await pool.query(
    `INSERT INTO transactions (tenant_id, tipo, referencia_id, referencia_tipo, monto, forma_pago, descripcion, user_id)
     VALUES ($1,'venta',$2,'producto',2,'efectivo','Venta VTA-E2E-1',$3),($1,'venta',$4,'producto',1,'efectivo','Venta VTA-E2E-1',$3)`,
    [tenantId, ids["Lapicero"], admins[0].id, ids["Cuaderno"]]
  );
  await closeTestDb();
}
