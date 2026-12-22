import { z } from "zod";
import { verifyPassword } from "./auth.js";
import { HttpError } from "./errors.js";
import { requirePermission } from "./permissions.js";

const querySchema = z.object({
  limit: z.coerce.number().int().positive().default(50),
  offset: z.coerce.number().int().nonnegative().default(0),
  fechaDesde: z.string().optional(),
  fechaHasta: z.string().optional(),
  producto: z.string().optional(),
  tipo: z.enum(["entrada", "salida", "venta", "ajuste"]).optional(),
  revertida: z.enum(["0", "1"]).optional()
});

const revertSchema = z.object({
  password: z.string().min(1),
  motivo: z.string().optional()
});

async function listTransactions(client, tenantId, query = {}) {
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
    sql += " AND t.revertida = true";
  } else if (query.revertida === "0") {
    sql += " AND (t.revertida = false OR t.revertida IS NULL)";
  }

  sql += ` ORDER BY t.created_at DESC LIMIT $${idx++}`;
  params.push(Number(query.limit) || 50);
  if (query.offset) {
    sql += ` OFFSET $${idx++}`;
    params.push(Number(query.offset) || 0);
  }

  const { rows } = await client.query(sql, params);
  return {
    transactions: rows.map((r) => ({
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
      motivo_reversion: r.motivo_reversion || null
    }))
  };
}

async function assertAdminPassword(client, tenantId, userId, password) {
  const { rows } = await client.query(
    "SELECT * FROM users WHERE id = $1 AND tenant_id = $2 AND activo = TRUE",
    [userId, tenantId]
  );
  const user = rows[0] || null;
  if (!user) throw new HttpError(404, "Usuario no encontrado");
  if (!(await verifyPassword(password, user.password_hash))) {
    throw new HttpError(403, "Contraseña incorrecta");
  }
}

async function revertTransaction(client, tenantId, { movimientoId, usuarioId, motivo }) {
  const { rows: txRow } = await client.query(
    "SELECT * FROM transactions WHERE id = $1 AND tenant_id = $2 FOR UPDATE",
    [movimientoId, tenantId]
  );
  const tx = txRow[0];
  if (!tx) throw new HttpError(404, "Transacción no encontrada");
  if (tx.revertida) throw new HttpError(400, "La transacción ya está cancelada");
  if (tx.referencia_id && tx.referencia_tipo === "producto") {
    const delta = tx.tipo === "venta" || tx.tipo === "salida" ? tx.monto : -tx.monto;
    await client.query(
      "UPDATE productos SET stock = stock + $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3",
      [delta, tx.referencia_id, tenantId]
    );
  }
  if (tx.tipo === "venta" && tx.descripcion) {
    const folio = String(tx.descripcion).replace(/^Venta\s+/, "");
    if (folio && folio !== String(tx.descripcion)) {
      await client.query(
        "UPDATE ventas SET estatus = 'anulada' WHERE tenant_id = $1 AND folio = $2 AND estatus = 'completada'",
        [tenantId, folio]
      );
    }
  }
  await client.query(
    "UPDATE transactions SET revertida = true, revertida_por = $1, motivo_reversion = $2 WHERE id = $3 AND tenant_id = $4",
    [usuarioId, motivo || null, movimientoId, tenantId]
  );
  return { reverted: true };
}

async function restoreTransaction(client, tenantId, { movimientoId }) {
  const { rows: txRow } = await client.query(
    "SELECT * FROM transactions WHERE id = $1 AND tenant_id = $2 FOR UPDATE",
    [movimientoId, tenantId]
  );
  const tx = txRow[0];
  if (!tx) throw new HttpError(404, "Transacción no encontrada");
  if (!tx.revertida) throw new HttpError(409, "La transacción no está cancelada");

  let venta = null;
  if (tx.tipo === "venta" && tx.descripcion) {
    const folio = String(tx.descripcion).replace(/^Venta\s+/, "");
    if (folio && folio !== String(tx.descripcion)) {
      const { rows: ventas } = await client.query(
        "SELECT * FROM ventas WHERE tenant_id = $1 AND folio = $2 FOR UPDATE",
        [tenantId, folio]
      );
      venta = ventas[0] || null;
    }
  }

  if (tx.referencia_id && tx.referencia_tipo === "producto") {
    const delta = tx.tipo === "venta" || tx.tipo === "salida" ? -tx.monto : tx.monto;
    const { rows: product } = await client.query(
      "SELECT stock FROM productos WHERE id = $1 AND tenant_id = $2 FOR UPDATE",
      [tx.referencia_id, tenantId]
    );
    if (!product[0] || Number(product[0].stock) + Number(delta) < 0) {
      throw new HttpError(409, "No se pudo restaurar la transacción: stock insuficiente.");
    }
    await client.query(
      "UPDATE productos SET stock = stock + $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3",
      [delta, tx.referencia_id, tenantId]
    );
  }

  await client.query(
    "UPDATE transactions SET revertida = false, revertida_por = NULL, motivo_reversion = NULL WHERE id = $1 AND tenant_id = $2",
    [movimientoId, tenantId]
  );

  if (venta && venta.estatus === "anulada") {
    const { rows: remaining } = await client.query(
      `SELECT COUNT(*)::INTEGER AS pendientes FROM transactions
       WHERE tenant_id = $1 AND descripcion = $2 AND revertida = TRUE`,
      [tenantId, tx.descripcion]
    );
    if (Number(remaining[0]?.pendientes) === 0) {
      await client.query(
        "UPDATE ventas SET estatus = 'completada' WHERE id = $1 AND tenant_id = $2 AND estatus = 'anulada'",
        [venta.id, tenantId]
      );
    }
  }
  return { restored: true };
}

async function parseJson(request) {
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, "Los datos enviados no son válidos.");
  }
}

export async function handleTransactions(request, env, client, tenantId, segments) {
  const method = request.method;
  const [first, second] = segments;

  if (method === "GET" && segments.length === 0) {
    await requirePermission(request, env, client, tenantId, "reportes", "ver");
    const query = querySchema.parse(Object.fromEntries(new URL(request.url).searchParams));
    return Response.json(await listTransactions(client, tenantId, query));
  }

  if (method === "POST" && second === "revertir") {
    const { user } = await requirePermission(request, env, client, tenantId, "ventas", "eliminar");
    const { password, motivo } = revertSchema.parse(await parseJson(request));
    await assertAdminPassword(client, tenantId, user.id, password);
    return Response.json(await revertTransaction(client, tenantId, { movimientoId: first, usuarioId: user.id, motivo }));
  }

  if (method === "POST" && second === "restaurar") {
    const { user } = await requirePermission(request, env, client, tenantId, "ventas", "eliminar");
    const { password } = revertSchema.parse(await parseJson(request));
    await assertAdminPassword(client, tenantId, user.id, password);
    return Response.json(await restoreTransaction(client, tenantId, { movimientoId: first, usuarioId: user.id }));
  }

  throw new HttpError(404, "Recurso no encontrado");
}
