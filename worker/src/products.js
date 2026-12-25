import { z } from "zod";
import { HttpError } from "./errors.js";
import { hasPermission, requirePermission } from "./permissions.js";

const productSchema = z.object({
  nombre: z.string().min(1),
  sku: z.string().optional().nullable(),
  categoria: z.string().optional().nullable(),
  cantidad_stock: z.coerce.number().int().nonnegative().default(0),
  stock_minimo: z.coerce.number().int().nonnegative().default(0),
  precio: z.coerce.number().int().nonnegative(),
  costo: z.coerce.number().int().nonnegative().default(0),
  codigo_barras: z.string().optional().nullable(),
  imagen_url: z.string().optional().nullable()
});

const movementSchema = z.object({
  tipo: z.enum(["entrada", "salida"]),
  cantidad: z.coerce.number().int().positive(),
  nota: z.string().optional()
});

export function normalizeProductName(value) {
  return String(value || "").trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ");
}

function mapProductRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    nombre: row.nombre,
    sku: row.codigo || null,
    codigo_barras: null,
    categoria: null,
    cantidad_stock: Number(row.stock),
    stock_minimo: Number(row.stock_minimo),
    precio: Number(row.precio_venta),
    costo: Number(row.precio_compra),
    activo: row.activo ? 1 : 0,
    imagen_url: row.imagen_url || null,
    thumbnail_url: row.thumbnail_url || null,
    en_papelera: row.activo ? 0 : 1,
    creado_en: row.created_at,
    actualizado_en: row.updated_at,
    fecha_eliminacion: null,
    eliminado_por: null
  };
}

function hideCost(product) {
  const { costo, precio_compra, ...visible } = product;
  return visible;
}

async function parseJson(request) {
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, "Los datos enviados no son válidos.");
  }
}

async function listProducts(client, tenantId, search, canSeeCost) {
  const term = `%${search}%`;
  const { rows } = await client.query(
    `SELECT * FROM productos
     WHERE tenant_id = $1 AND activo = TRUE
       AND ($2 = '%%' OR nombre ILIKE $2 OR codigo ILIKE $2)
     ORDER BY (stock <= 0) DESC, (stock > 0 AND stock <= GREATEST(stock_minimo, 5)) DESC, nombre ASC`,
    [tenantId, term]
  );
  const { rows: counts } = await client.query(
    `SELECT COUNT(*) FILTER (WHERE stock <= 0)::INTEGER AS out_of_stock_count,
            COUNT(*) FILTER (WHERE stock > 0 AND stock <= GREATEST(stock_minimo, 5))::INTEGER AS low_stock_count
     FROM productos WHERE tenant_id = $1 AND activo = TRUE`,
    [tenantId]
  );
  const products = rows.map(mapProductRow);
  return {
    products: canSeeCost ? products : products.map(hideCost),
    outOfStockCount: Number(counts[0]?.out_of_stock_count) || 0,
    lowStockCount: Number(counts[0]?.low_stock_count) || 0
  };
}

async function createProduct(client, tenantId, input) {
  const nombre = String(input.nombre || "").trim();
  const { rows } = await client.query(
    `INSERT INTO productos (tenant_id, codigo, nombre, precio_compra, precio_venta, stock, stock_minimo)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [tenantId, input.sku || null, nombre, input.costo || 0, input.precio || 0, input.cantidad_stock || 0, input.stock_minimo || 0]
  );
  return mapProductRow(rows[0]);
}

async function updateProduct(client, tenantId, id, input) {
  const { rows: existing } = await client.query(
    "SELECT * FROM productos WHERE id = $1 AND tenant_id = $2",
    [id, tenantId]
  );
  if (!existing[0]) throw new HttpError(404, "Producto no encontrado");
  const { rows } = await client.query(
    `UPDATE productos
     SET codigo = COALESCE($1, codigo),
         nombre = COALESCE($2, nombre),
         precio_compra = COALESCE($3, precio_compra),
         precio_venta = COALESCE($4, precio_venta),
         stock = COALESCE($5, stock),
         stock_minimo = COALESCE($6, stock_minimo),
         activo = COALESCE($7, activo),
         updated_at = NOW()
     WHERE id = $8 AND tenant_id = $9
     RETURNING *`,
    [input.sku, input.nombre, input.costo, input.precio, input.cantidad_stock, input.stock_minimo, input.activo, id, tenantId]
  );
  return mapProductRow(rows[0] || null);
}

async function deleteProduct(client, tenantId, id) {
  const { rows } = await client.query(
    `UPDATE productos SET activo = FALSE, updated_at = NOW()
     WHERE id = $1 AND tenant_id = $2 AND activo = TRUE
     RETURNING id`,
    [id, tenantId]
  );
  if (!rows[0]) throw new HttpError(404, "Producto no encontrado");
  return { deleted: false, trash: true, message: "Producto movido a la papelera." };
}

async function listTrashProducts(client, tenantId) {
  const { rows } = await client.query(
    "SELECT * FROM productos WHERE tenant_id = $1 AND activo = FALSE ORDER BY updated_at DESC",
    [tenantId]
  );
  return rows.map(mapProductRow);
}

async function restoreProduct(client, tenantId, id) {
  const { rows } = await client.query(
    `UPDATE productos SET activo = TRUE, updated_at = NOW()
     WHERE id = $1 AND tenant_id = $2 AND activo = FALSE
     RETURNING *`,
    [id, tenantId]
  );
  if (!rows[0]) throw new HttpError(404, "Producto no encontrado en la papelera");
  return { restored: true, product: mapProductRow(rows[0]) };
}

async function purgeOldTrash(client, tenantId, days = 7) {
  const { rowCount } = await client.query(
    `DELETE FROM productos WHERE tenant_id = $1 AND activo = FALSE
     AND updated_at <= NOW() - ($2 || ' days')::INTERVAL`,
    [tenantId, days]
  );
  return { purged: rowCount };
}

async function updateStock(client, tenantId, productoId, { tipo, cantidad, usuarioId, nota }) {
  const { rows: product } = await client.query(
    "SELECT * FROM productos WHERE id = $1 AND tenant_id = $2 AND activo = TRUE FOR UPDATE",
    [productoId, tenantId]
  );
  if (!product[0]) throw new HttpError(404, "Producto no encontrado");
  const delta = tipo === "entrada" ? cantidad : -cantidad;
  if (Number(product[0].stock) + delta < 0) {
    throw new HttpError(409, "No se pudo completar el movimiento: stock insuficiente.");
  }
  const { rows: updated } = await client.query(
    "UPDATE productos SET stock = stock + $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3 RETURNING *",
    [delta, productoId, tenantId]
  );
  await client.query(
    `INSERT INTO transactions (tenant_id, tipo, referencia_id, referencia_tipo, monto, descripcion, user_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [tenantId, tipo, productoId, "producto", cantidad, nota || null, usuarioId]
  );
  return mapProductRow(updated[0]);
}

export async function handleProducts(request, env, client, tenantId, segments) {
  const method = request.method;
  const [first, second] = segments;

  if (method === "GET" && segments.length === 0) {
    const { user } = await requirePermission(request, env, client, tenantId, "productos", "ver");
    const search = new URL(request.url).searchParams.get("search") || "";
    const canSeeCost = await hasPermission(client, tenantId, user.id, "reportes", "ver");
    return Response.json(await listProducts(client, tenantId, search, canSeeCost));
  }

  if (method === "GET" && first === "papelera") {
    await requirePermission(request, env, client, tenantId, "productos", "ver", { adminOnly: true });
    return Response.json({ products: await listTrashProducts(client, tenantId) });
  }

  if (method === "POST" && segments.length === 0) {
    await requirePermission(request, env, client, tenantId, "productos", "crear", { adminOnly: true });
    const input = productSchema.parse(await parseJson(request));
    return Response.json({ product: await createProduct(client, tenantId, input) });
  }

  if (method === "POST" && first === "purgar") {
    await requirePermission(request, env, client, tenantId, "productos", "eliminar", { adminOnly: true });
    return Response.json(await purgeOldTrash(client, tenantId, 7));
  }

  if (method === "PUT" && first) {
    await requirePermission(request, env, client, tenantId, "productos", "editar", { adminOnly: true });
    const input = productSchema.partial().parse(await parseJson(request));
    return Response.json({ product: await updateProduct(client, tenantId, first, input) });
  }

  if (method === "DELETE" && first) {
    await requirePermission(request, env, client, tenantId, "productos", "eliminar", { adminOnly: true });
    const result = await deleteProduct(client, tenantId, first);
    return Response.json({ ...result, message: "Producto movido a la papelera." });
  }

  if (method === "POST" && second === "restaurar") {
    await requirePermission(request, env, client, tenantId, "productos", "editar", { adminOnly: true });
    return Response.json(await restoreProduct(client, tenantId, first));
  }

  if (method === "POST" && second === "imagen") {
    await requirePermission(request, env, client, tenantId, "productos", "editar", { adminOnly: true });
    throw new HttpError(501, "No disponible");
  }

  if (method === "POST" && second === "movimientos") {
    const { user } = await requirePermission(request, env, client, tenantId, "stock", "crear", { adminOnly: true });
    const input = movementSchema.parse(await parseJson(request));
    return Response.json({
      product: await updateStock(client, tenantId, first, { ...input, usuarioId: user.id })
    });
  }

  throw new HttpError(404, "Recurso no encontrado");
}
