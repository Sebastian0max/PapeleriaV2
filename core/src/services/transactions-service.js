import { getDb } from "../db/connection.js";

// ── Postgres helpers ──────────────────────────────────────────────

async function listTransactionsPostgres(client, tenantId, query = {}) {
  let sql = `
    SELECT t.*, p.nombre AS producto_nombre, u.nombre AS usuario_nombre, ru.nombre AS reverter_nombre
    FROM transactions t
    LEFT JOIN productos p ON p.id = t.referencia_id AND t.referencia_tipo = 'producto'
    LEFT JOIN users u ON u.id = t.user_id
    LEFT JOIN users ru ON ru.id = t.revertida_por
    WHERE t.tenant_id = $1
  `;
  const params = [tenantId];
  let idx = 2;

  if (query.fechaDesde) {
    sql += ` AND t.created_at >= $${idx++}`;
    params.push(query.fechaDesde);
  }
  if (query.fechaHasta) {
    sql += ` AND t.created_at <= $${idx++}`;
    params.push(query.fechaHasta);
  }
  if (query.producto) {
    sql += ` AND (p.nombre ILIKE $${idx} OR p.codigo ILIKE $${idx})`;
    idx += 1;
    params.push(`%${query.producto}%`);
  }
  if (query.tipo) {
    sql += ` AND t.tipo = $${idx++}`;
    params.push(query.tipo);
  }
  if (query.revertida === "1") {
    sql += ` AND t.revertida = true`;
  } else if (query.revertida === "0") {
    sql += ` AND (t.revertida = false OR t.revertida IS NULL)`;
  }

  sql += ` ORDER BY t.created_at DESC LIMIT $${idx++}`;
  params.push(Number(query.limit) || 50);

  if (query.offset) {
    sql += ` OFFSET $${idx++}`;
    params.push(Number(query.offset) || 0);
  }

  const { rows } = await client.query(sql, params);
  return { transactions: rows.map(r => ({
    id: r.id,
    producto_id: r.referencia_id,
    producto_nombre: r.producto_nombre || null,
    tipo: r.tipo,
    cantidad: Math.abs(Number(r.monto)),
    fecha: r.created_at,
    nota: r.descripcion,
    usuario_id: r.user_id,
    usuario_nombre: r.usuario_nombre || null,
    revertida: r.revertida,
    revertida_por_usuario: r.reverter_nombre || null,
    motivo_reversion: r.motivo_reversion || null,
  })) };
}

async function revertTransactionPostgres(client, tenantId, { movimientoId, usuarioId, motivo }) {
  const { rows: txRow } = await client.query(
    'SELECT * FROM transactions WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
    [movimientoId, tenantId]
  );
  const tx = txRow[0];
  if (!tx) {
    const error = new Error("Transacción no encontrada");
    error.statusCode = 404;
    throw error;
  }
  if (tx.revertida) {
    const error = new Error("La transacción ya está cancelada");
    error.statusCode = 400;
    throw error;
  }
  if (tx.referencia_id && tx.referencia_tipo === 'producto') {
    const delta = tx.tipo === 'venta' || tx.tipo === 'salida' ? tx.monto : -tx.monto;
    await client.query(
      `UPDATE productos SET stock = stock + $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3`,
      [delta, tx.referencia_id, tenantId]
    );
  }
  if (tx.tipo === 'venta' && tx.descripcion) {
    const folio = String(tx.descripcion).replace(/^Venta\s+/, "");
    if (folio && folio !== String(tx.descripcion)) {
      await client.query(
        `UPDATE ventas SET estatus = 'anulada' WHERE tenant_id = $1 AND folio = $2 AND estatus = 'completada'`,
        [tenantId, folio]
      );
    }
  }
  await client.query(
    `UPDATE transactions SET revertida = true, revertida_por = $1, motivo_reversion = $2 WHERE id = $3 AND tenant_id = $4`,
    [usuarioId, motivo || null, movimientoId, tenantId]
  );
  return { reverted: true };
}

async function restoreTransactionPostgres(client, tenantId, { movimientoId, usuarioId, motivo }) {
  const { rows: txRow } = await client.query(
    'SELECT * FROM transactions WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
    [movimientoId, tenantId]
  );
  const tx = txRow[0];
  if (!tx) {
    const error = new Error("Transacción no encontrada");
    error.statusCode = 404;
    throw error;
  }
  if (!tx.revertida) {
    const error = new Error("La transacción no está cancelada");
    error.statusCode = 409;
    throw error;
  }

  let venta = null;
  if (tx.tipo === 'venta' && tx.descripcion) {
    const folio = String(tx.descripcion).replace(/^Venta\s+/, "");
    if (folio && folio !== String(tx.descripcion)) {
      const { rows: ventas } = await client.query(
        'SELECT * FROM ventas WHERE tenant_id = $1 AND folio = $2 FOR UPDATE',
        [tenantId, folio]
      );
      venta = ventas[0] || null;
    }
  }

  if (tx.referencia_id && tx.referencia_tipo === 'producto') {
    const delta = tx.tipo === 'venta' || tx.tipo === 'salida' ? -tx.monto : tx.monto;
    const { rows: product } = await client.query(
      'SELECT stock FROM productos WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
      [tx.referencia_id, tenantId]
    );
    if (!product[0] || Number(product[0].stock) + Number(delta) < 0) {
      const error = new Error("No se pudo restaurar la transacción: stock insuficiente.");
      error.statusCode = 409;
      throw error;
    }
    await client.query(
      `UPDATE productos SET stock = stock + $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3`,
      [delta, tx.referencia_id, tenantId]
    );
  }

  await client.query(
    `UPDATE transactions SET revertida = false, revertida_por = NULL, motivo_reversion = NULL WHERE id = $1 AND tenant_id = $2`,
    [movimientoId, tenantId]
  );

  if (venta && venta.estatus === 'anulada') {
    const { rows: remaining } = await client.query(
      `SELECT COUNT(*)::INTEGER AS pendientes FROM transactions
       WHERE tenant_id = $1 AND descripcion = $2 AND revertida = TRUE`,
      [tenantId, tx.descripcion]
    );
    if (Number(remaining[0]?.pendientes) === 0) {
      await client.query(
        `UPDATE ventas SET estatus = 'completada' WHERE id = $1 AND tenant_id = $2 AND estatus = 'anulada'`,
        [venta.id, tenantId]
      );
    }
  }

  return { restored: true };
}

// ── Exported functions (dual-mode) ────────────────────────────────

export function listTransactions(query = {}, { client, tenantId } = {}) {
  if (client) return listTransactionsPostgres(client, tenantId, query);
  const { limit = 50, offset = 0, fechaDesde, fechaHasta, tipo, producto } = query;
  let sql = `
    SELECT m.*, p.nombre AS producto_nombre
    FROM movimientos m
    LEFT JOIN productos p ON p.id = m.producto_id
    WHERE m.en_papelera = 0
  `;
  const params = [];
  if (fechaDesde) { sql += " AND m.fecha >= ?"; params.push(fechaDesde); }
  if (fechaHasta) { sql += " AND m.fecha <= ?"; params.push(fechaHasta); }
  if (producto) { sql += " AND (p.nombre LIKE ? OR p.sku LIKE ? OR p.codigo_barras LIKE ?)"; params.push(`%${producto}%`, `%${producto}%`, `%${producto}%`); }
  if (tipo) { sql += " AND m.tipo = ?"; params.push(tipo); }
  if (query.revertida === "1") {
    sql += " AND m.revertida = 1";
  } else if (query.revertida === "0") {
    sql += " AND (m.revertida = 0 OR m.revertida IS NULL)";
  }
  sql += " ORDER BY m.fecha DESC LIMIT ? OFFSET ?";
  params.push(Number(limit), Number(offset));
  return getDb().prepare(sql).all(...params);
}

export function revertTransaction({ movimientoId, usuarioId, motivo }, { client, tenantId } = {}) {
  if (client) return revertTransactionPostgres(client, tenantId, { movimientoId, usuarioId, motivo });
  const db = getDb();
  const tx = db.prepare("SELECT * FROM movimientos WHERE id = ? AND en_papelera = 0").get(movimientoId);
  if (!tx) {
    const error = new Error("Transacción no encontrada");
    error.statusCode = 404;
    throw error;
  }
  try {
    db.exec("BEGIN");
    if (tx.tipo === "venta") {
      db.prepare("UPDATE productos SET cantidad_stock = cantidad_stock + ? WHERE id = ?")
        .run(tx.cantidad, tx.producto_id);
    } else if (tx.tipo === "entrada") {
      db.prepare("UPDATE productos SET cantidad_stock = cantidad_stock - ? WHERE id = ?")
        .run(tx.cantidad, tx.producto_id);
    }
    if (tx.tipo === "venta") {
      const match = /Venta #(\d+)/.exec(tx.nota || "");
      if (match) {
        db.prepare("UPDATE ventas SET anulada = 1 WHERE id = ? AND anulada = 0").run(Number(match[1]));
      }
    }
    db.prepare("UPDATE movimientos SET revertida = 1, revertida_por = ?, motivo_reversion = ? WHERE id = ?")
      .run(usuarioId, motivo || null, movimientoId);
    db.exec("COMMIT");
  } catch (error) {
    if (String(error).includes("constraint")) db.exec("ROLLBACK");
    throw error;
  }
  return { reverted: true };
}

export function restoreTransaction({ movimientoId, usuarioId }, { client, tenantId } = {}) {
  if (client) return restoreTransactionPostgres(client, tenantId, { movimientoId, usuarioId });
  const db = getDb();
  const tx = db.prepare("SELECT * FROM movimientos WHERE id = ? AND en_papelera = 0").get(movimientoId);
  if (!tx) {
    const error = new Error("Transacción no encontrada");
    error.statusCode = 404;
    throw error;
  }
  if (!tx.revertida) {
    const error = new Error("La transacción no está cancelada");
    error.statusCode = 409;
    throw error;
  }
  try {
    db.exec("BEGIN");
    if (tx.tipo === "venta") {
      db.prepare("UPDATE productos SET cantidad_stock = cantidad_stock - ? WHERE id = ?")
        .run(tx.cantidad, tx.producto_id);
      const match = /Venta #(\d+)/.exec(tx.nota || "");
      if (match) {
        db.prepare("UPDATE ventas SET anulada = 0 WHERE id = ? AND anulada = 1").run(Number(match[1]));
      }
    } else if (tx.tipo === "entrada") {
      db.prepare("UPDATE productos SET cantidad_stock = cantidad_stock + ? WHERE id = ?")
        .run(tx.cantidad, tx.producto_id);
    }
    db.prepare("UPDATE movimientos SET revertida = 0, revertida_por = NULL, motivo_reversion = NULL WHERE id = ?")
      .run(movimientoId);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return { restored: true };
}

// ── Weekly purge: archive & delete old cancelled transactions ──────

async function purgeOldCancelledPostgres(client, tenantId) {
  const { rows: old } = await client.query(
    `SELECT * FROM transactions WHERE tenant_id = $1 AND revertida = true AND created_at < NOW() - INTERVAL '7 days'`,
    [tenantId]
  );
  if (old.length === 0) return { purged: 0 };

  for (const tx of old) {
    await client.query(
      `INSERT INTO audit_log (tenant_id, user_id, accion, entidad, entidad_id, detalle)
       VALUES ($1, $2, 'purge_cancelled', 'transactions', $3, $4)`,
      [tenantId, tx.revertida_por || tx.user_id, tx.id, JSON.stringify({
        tipo: tx.tipo, referencia_id: tx.referencia_id, referencia_tipo: tx.referencia_tipo,
        monto: tx.monto, descripcion: tx.descripcion, created_at: tx.created_at,
        motivo_reversion: tx.motivo_reversion
      })]
    );
  }

  const { rowCount } = await client.query(
    `DELETE FROM transactions WHERE tenant_id = $1 AND revertida = true AND created_at < NOW() - INTERVAL '7 days'`,
    [tenantId]
  );
  return { purged: rowCount };
}

function purgeOldCancelledSqlite(db) {
  const { changes } = db.prepare(
    `DELETE FROM movimientos WHERE revertida = 1 AND fecha < datetime('now', '-7 days')`
  ).run();
  return { purged: changes };
}

export function purgeOldCancelled({ client, tenantId } = {}) {
  if (client) return purgeOldCancelledPostgres(client, tenantId);
  return purgeOldCancelledSqlite(getDb());
}
