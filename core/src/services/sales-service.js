import { getDb } from "../db/connection.js";

// ── Postgres helpers ──────────────────────────────────────────────

function mapVentaRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    folio: row.folio,
    producto_id: row.producto_id,
    cantidad: Number(row.cantidad),
    precio_unitario: Number(row.precio_unitario),
    total: Number(row.total),
    usuario_id: row.user_id,
    anulada: row.estatus === "anulada" ? 1 : 0,
    fecha: row.created_at,
    producto_nombre: row.producto_nombre,
    usuario: row.usuario,
  };
}

async function createSalePostgres(client, tenantId, { items, usuarioId }) {
  const productIds = items.map((item) => item.productoId);
  const { rows: products } = await client.query(
    `SELECT * FROM productos
     WHERE tenant_id = $1 AND id = ANY($2) AND activo = TRUE
     ORDER BY id
     FOR UPDATE`,
    [tenantId, productIds]
  );
  const productsById = new Map(products.map((product) => [product.id, product]));

  for (const item of items) {
    const product = productsById.get(item.productoId);
    if (!product) {
      const error = new Error("No se pudo completar la venta: uno de los productos no existe.");
      error.statusCode = 404;
      throw error;
    }
    if (Number(product.stock) < item.cantidad) {
      const error = new Error(`No se pudo completar la venta: solo hay ${product.stock} unidades disponibles de ${product.nombre}.`);
      error.statusCode = 409;
      throw error;
    }
    if (Number(product.precio_venta) <= 0) {
      const error = new Error(`No se pudo completar la venta: ${product.nombre} no tiene un precio válido configurado.`);
      error.statusCode = 409;
      throw error;
    }
  }

  const total = items.reduce((sum, item) => sum + Number(productsById.get(item.productoId).precio_venta) * item.cantidad, 0);
  const folio = `VTA-${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  const { rows: venta } = await client.query(
    `INSERT INTO ventas (tenant_id, folio, user_id, total, forma_pago, estatus)
     VALUES ($1, $2, $3, $4, $5, $6)
     RETURNING *`,
    [tenantId, folio, usuarioId, total, "efectivo", "completada"]
  );

  const detalles = items.map((item) => {
    const product = productsById.get(item.productoId);
    return {
      producto_id: item.productoId,
      producto_nombre: product.nombre,
      cantidad: item.cantidad,
      precio_unitario: Number(product.precio_venta),
      costo_unitario: Number(product.precio_compra) || 0,
      subtotal: Number(product.precio_venta) * item.cantidad
    };
  });
  const itemIds = detalles.map((detalle) => detalle.producto_id);
  const itemCantidades = detalles.map((detalle) => detalle.cantidad);
  await client.query(
    `INSERT INTO ventas_detalle (tenant_id, venta_id, producto_id, cantidad, precio_unitario, costo_unitario, subtotal)
     SELECT $1, $2, u.producto_id, u.cantidad, u.precio_unitario, u.costo_unitario, u.subtotal
     FROM unnest($3::uuid[], $4::int[], $5::numeric[], $6::numeric[], $7::numeric[]) AS u(producto_id, cantidad, precio_unitario, costo_unitario, subtotal)`,
    [
      tenantId,
      venta[0].id,
      itemIds,
      itemCantidades,
      detalles.map((detalle) => detalle.precio_unitario),
      detalles.map((detalle) => detalle.costo_unitario),
      detalles.map((detalle) => detalle.subtotal)
    ]
  );
  await client.query(
    `UPDATE productos p
     SET stock = p.stock - u.cantidad, updated_at = NOW()
     FROM unnest($1::uuid[], $2::int[]) AS u(producto_id, cantidad)
     WHERE p.tenant_id = $3 AND p.id = u.producto_id`,
    [itemIds, itemCantidades, tenantId]
  );
  await client.query(
    `INSERT INTO transactions (tenant_id, tipo, referencia_id, referencia_tipo, monto, forma_pago, descripcion, user_id)
     SELECT $1, 'venta', u.producto_id, 'producto', u.cantidad, 'efectivo', $2, $3
     FROM unnest($4::uuid[], $5::int[]) AS u(producto_id, cantidad)`,
    [tenantId, `Venta ${folio}`, usuarioId, itemIds, itemCantidades]
  );

  const first = detalles[0];
  return {
    ...venta[0],
    productos: detalles,
    producto_nombre: first.producto_nombre,
    usuario: null,
    producto_id: first.producto_id,
    cantidad: first.cantidad,
    precio_unitario: first.precio_unitario,
  };
}

async function listSalesPostgres(client, tenantId) {
  const { rows } = await client.query(
    `SELECT v.id, v.folio, v.user_id, v.total, v.forma_pago, v.estatus, v.created_at,
            u.nombre AS usuario,
            (SELECT p.nombre FROM ventas_detalle vd JOIN productos p ON p.id = vd.producto_id
              WHERE vd.venta_id = v.id AND vd.tenant_id = v.tenant_id ORDER BY vd.cantidad DESC LIMIT 1) AS producto_nombre,
            (SELECT vd.producto_id FROM ventas_detalle vd
              WHERE vd.venta_id = v.id AND vd.tenant_id = v.tenant_id ORDER BY vd.cantidad DESC LIMIT 1) AS producto_id,
            (SELECT SUM(vd.cantidad) FROM ventas_detalle vd
              WHERE vd.venta_id = v.id AND vd.tenant_id = v.tenant_id) AS cantidad,
            (SELECT MAX(vd.precio_unitario) FROM ventas_detalle vd
              WHERE vd.venta_id = v.id AND vd.tenant_id = v.tenant_id) AS precio_unitario
     FROM ventas v
     LEFT JOIN users u ON u.id = v.user_id
     WHERE v.tenant_id = $1 AND v.estatus = 'completada'
     ORDER BY v.created_at DESC
     LIMIT 100`,
     [tenantId]
   );
   const ventaIds = rows.map((row) => row.id);
   const detallesByVenta = new Map();
   if (ventaIds.length > 0) {
     const { rows: detalles } = await client.query(
       `SELECT vd.venta_id, vd.producto_id, p.nombre AS producto_nombre, vd.cantidad, vd.precio_unitario, vd.subtotal
        FROM ventas_detalle vd
        JOIN productos p ON p.id = vd.producto_id AND p.tenant_id = vd.tenant_id
        WHERE vd.tenant_id = $1 AND vd.venta_id = ANY($2)
        ORDER BY vd.venta_id, p.nombre`,
       [tenantId, ventaIds]
     );
     for (const detalle of detalles) {
       const lines = detallesByVenta.get(detalle.venta_id) || [];
       lines.push({
         producto_id: detalle.producto_id,
         producto_nombre: detalle.producto_nombre,
         cantidad: Number(detalle.cantidad),
         precio_unitario: Number(detalle.precio_unitario),
         subtotal: Number(detalle.subtotal)
       });
       detallesByVenta.set(detalle.venta_id, lines);
     }
   }
   return rows.map((row) => ({ ...mapVentaRow(row), detalles: detallesByVenta.get(row.id) || [] }));
 }

async function deleteSalePostgres(client, tenantId, ventaId, usuarioId) {
  const { rows: venta } = await client.query(
    'SELECT * FROM ventas WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
    [ventaId, tenantId]
  );
  if (!venta[0]) {
    const error = new Error("Venta no encontrada");
    error.statusCode = 404;
    throw error;
  }
  if (venta[0].estatus === "anulada") {
    const error = new Error("La venta ya esta anulada");
    error.statusCode = 400;
    throw error;
  }
  const { rows: detalle } = await client.query(
    'SELECT * FROM ventas_detalle WHERE venta_id = $1 AND tenant_id = $2',
    [ventaId, tenantId]
  );
  for (const item of detalle) {
    await client.query(
      `UPDATE productos SET stock = stock + $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3`,
      [item.cantidad, item.producto_id, tenantId]
    );
  }
  await client.query(
    `UPDATE ventas SET estatus = 'anulada' WHERE id = $1 AND tenant_id = $2`,
    [ventaId, tenantId]
  );
  await client.query(
    `UPDATE transactions SET revertida = TRUE, revertida_por = $1, motivo_reversion = 'Venta anulada'
     WHERE tenant_id = $2
       AND tipo = 'venta'
       AND descripcion = 'Venta ' || (SELECT folio FROM ventas WHERE id = $3 AND tenant_id = $2)
       AND revertida = FALSE`,
    [usuarioId, tenantId, ventaId]
  );
  return { deleted: true };
}

function normalizeSaleItems({ productos, productoId, cantidad } = {}) {
  const source = Array.isArray(productos) && productos.length > 0
    ? productos
    : [{ productoId, cantidad }];
  const merged = new Map();

  for (const item of source) {
    if (!item || !item.productoId || typeof item.cantidad === "undefined" || item.cantidad === null) {
      const error = new Error("No se pudo completar la venta: la cantidad ingresada no es válida.");
      error.statusCode = 400;
      throw error;
    }
    const parsedCantidad = Number(item.cantidad);
    if (!Number.isInteger(parsedCantidad) || parsedCantidad <= 0) {
      const error = new Error("No se pudo completar la venta: la cantidad ingresada no es válida.");
      error.statusCode = 400;
      throw error;
    }
    const key = String(item.productoId);
    merged.set(key, {
      productoId: key,
      cantidad: (merged.get(key)?.cantidad || 0) + parsedCantidad
    });
  }

  return [...merged.values()];
}

export function createSale({ productos, productoId, cantidad, usuarioId, client, tenantId } = {}) {
  const items = normalizeSaleItems({ productos, productoId, cantidad });
  if (client) return createSalePostgres(client, tenantId, { items, usuarioId });
  if (items.length > 1) {
    const error = new Error("Las ventas con varios productos requieren PostgreSQL.");
    error.statusCode = 501;
    throw error;
  }
  const db = getDb();
  const item = items[0];
  const product = db.prepare("SELECT * FROM productos WHERE id = ?").get(item.productoId);
  if (!product) {
    const error = new Error("No se pudo completar la venta: el producto no existe.");
    error.statusCode = 404;
    throw error;
  }
  if (!product.activo) {
    const error = new Error("No se pudo completar la venta: este producto ya no está disponible.");
    error.statusCode = 409;
    throw error;
  }
  if (!product.precio || product.precio <= 0) {
    const error = new Error("No se pudo completar la venta: el producto no tiene un precio válido configurado.");
    error.statusCode = 409;
    throw error;
  }
  if (product.cantidad_stock < item.cantidad) {
    const error = new Error(`No se pudo completar la venta: solo hay ${product.cantidad_stock} unidades disponibles.`);
    error.statusCode = 409;
    throw error;
  }
  const total = product.precio * item.cantidad;
  let ventaId;
  try {
    db.exec("BEGIN");
    db.prepare("UPDATE productos SET cantidad_stock = cantidad_stock - ?, actualizado_en = CURRENT_TIMESTAMP WHERE id = ?")
      .run(item.cantidad, item.productoId);
    const sale = db.prepare("INSERT INTO ventas (producto_id, cantidad, precio_unitario, total, usuario_id) VALUES (?, ?, ?, ?, ?)")
      .run(item.productoId, item.cantidad, product.precio, total, usuarioId);
    ventaId = sale.lastInsertRowid;
    db.prepare("INSERT INTO movimientos (producto_id, tipo, cantidad, usuario_id, nota) VALUES (?, 'venta', ?, ?, ?)")
      .run(item.productoId, item.cantidad, usuarioId, `Venta #${ventaId}`);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return db.prepare("SELECT v.*, p.nombre AS producto_nombre FROM ventas v JOIN productos p ON p.id = v.producto_id WHERE v.id = ?")
    .get(ventaId);
}

export function listSales({ client, tenantId } = {}) {
  if (client) return listSalesPostgres(client, tenantId);
  return getDb().prepare(`
    SELECT v.*, p.nombre AS producto_nombre, u.usuario
    FROM ventas v JOIN productos p ON p.id = v.producto_id JOIN usuarios u ON u.id = v.usuario_id
    WHERE v.anulada = 0 ORDER BY v.fecha DESC LIMIT 100
  `).all();
}

export function deleteSale(ventaId, usuarioId, { client, tenantId } = {}) {
  if (client) return deleteSalePostgres(client, tenantId, ventaId, usuarioId);
  const db = getDb();
  const venta = db.prepare("SELECT * FROM ventas WHERE id = ?").get(ventaId);
  if (!venta) {
    const error = new Error("Venta no encontrada");
    error.statusCode = 404;
    throw error;
  }
  if (venta.anulada) {
    const error = new Error("La venta ya esta anulada");
    error.statusCode = 400;
    throw error;
  }
  try {
    db.exec("BEGIN");
    db.prepare("UPDATE productos SET cantidad_stock = cantidad_stock + ?, actualizado_en = CURRENT_TIMESTAMP WHERE id = ?")
      .run(venta.cantidad, venta.producto_id);
    db.prepare("INSERT INTO movimientos (producto_id, tipo, cantidad, usuario_id, nota) VALUES (?, 'entrada', ?, ?, ?)")
      .run(venta.producto_id, venta.cantidad, usuarioId, `Anulacion de venta #${venta.id}`);
    db.prepare("UPDATE ventas SET anulada = 1 WHERE id = ?").run(venta.id);
    db.prepare("INSERT INTO bitacora_auditoria (usuario_id, entidad, entidad_id, accion, detalle) VALUES (?, 'venta', ?, 'eliminar', 'Anulacion de venta y restauracion de stock')")
      .run(usuarioId, venta.id);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return { deleted: true };
}