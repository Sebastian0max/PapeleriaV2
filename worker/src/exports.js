import { HttpError } from "./errors.js";
import { requirePermission } from "./permissions.js";

async function productos(client, tenantId) {
  const { rows } = await client.query(
    `SELECT p.id, p.nombre, p.stock AS cantidad_stock, p.precio_venta AS precio, p.stock_minimo, p.codigo AS codigo_barras, NULL AS sku, NULL AS categoria
     FROM productos p WHERE p.tenant_id = $1 ORDER BY p.nombre`,
    [tenantId]
  );
  return rows.map((p) => ({
    ID: p.id,
    Nombre: p.nombre,
    Stock: Number(p.cantidad_stock),
    Precio: Number(p.precio),
    "Stock Minimo": p.stock_minimo,
    "Codigo Barras": p.codigo_barras,
    SKU: p.sku,
    Categoria: p.categoria
  }));
}

async function ventas(client, tenantId) {
  const { rows } = await client.query(
    `SELECT v.id, v.folio, p.nombre AS producto, vd.cantidad, vd.precio_unitario, vd.subtotal AS total, v.created_at AS fecha, u.nombre AS vendedor
     FROM ventas v
     JOIN ventas_detalle vd ON vd.venta_id = v.id
     JOIN productos p ON p.id = vd.producto_id
     LEFT JOIN users u ON u.id = v.user_id
     WHERE v.tenant_id = $1 AND v.estatus = 'completada' ORDER BY v.created_at DESC`,
    [tenantId]
  );
  return rows.map((v) => ({
    ID: v.id,
    Producto: v.producto,
    Cantidad: Number(v.cantidad),
    "Precio Unitario": Number(v.precio_unitario),
    Total: Number(v.total),
    Fecha: v.fecha,
    Vendedor: v.vendedor
  }));
}

async function ganancias(client, tenantId, periodo) {
  const inicio = periodo === "semana"
    ? "DATE_TRUNC('week', NOW() AT TIME ZONE 'America/Bogota')"
    : periodo === "mes"
      ? "DATE_TRUNC('month', NOW() AT TIME ZONE 'America/Bogota')"
      : "DATE_TRUNC('day', NOW() AT TIME ZONE 'America/Bogota')";
  const { rows } = await client.query(
    `SELECT p.nombre, COALESCE(NULLIF(vd.costo_unitario, 0), p.precio_compra)::NUMERIC AS costo, vd.precio_unitario,
            SUM(vd.cantidad) AS cantidad, SUM(vd.subtotal) AS total
     FROM ventas v
     JOIN ventas_detalle vd ON vd.venta_id = v.id
     JOIN productos p ON p.id = vd.producto_id
     WHERE v.tenant_id = $1 AND v.estatus = 'completada'
       AND v.created_at AT TIME ZONE 'America/Bogota' >= ${inicio}
     GROUP BY p.id, p.nombre, COALESCE(NULLIF(vd.costo_unitario, 0), p.precio_compra), vd.precio_unitario
     ORDER BY p.nombre`,
    [tenantId]
  );
  return rows.map((g) => ({
    Producto: g.nombre,
    Costo: g.costo,
    "Precio Venta": g.precio_unitario,
    Cantidad: g.cantidad,
    "Venta Total": g.total,
    "Costo Total": Number(g.costo) * Number(g.cantidad),
    Ganancia: Number(g.total) - Number(g.costo) * Number(g.cantidad)
  }));
}

export async function handleExports(request, env, client, tenantId, segments) {
  if (request.method !== "GET") throw new HttpError(404, "Recurso no encontrado");
  await requirePermission(request, env, client, tenantId, "exportar", "ver");
  const [first, second] = segments;

  if (segments.length === 1 && first === "productos") {
    return Response.json({ productos: await productos(client, tenantId) });
  }
  if (segments.length === 1 && first === "ventas") {
    return Response.json({ ventas: await ventas(client, tenantId) });
  }
  if (segments.length === 1 && first === "ganancias") {
    const periodo = new URL(request.url).searchParams.get("periodo") || "dia";
    return Response.json({ ganancias: await ganancias(client, tenantId, periodo) });
  }
  if (segments.length === 1 && first === "reportes") {
    const { rows: hoy } = await client.query(
      `SELECT p.nombre, SUM(vd.cantidad) AS cantidad, SUM(vd.subtotal) AS total
       FROM ventas v
       JOIN ventas_detalle vd ON vd.venta_id = v.id
       JOIN productos p ON p.id = vd.producto_id
       WHERE v.tenant_id = $1 AND v.estatus = 'completada'
         AND v.created_at AT TIME ZONE 'America/Bogota' >= DATE_TRUNC('day', NOW() AT TIME ZONE 'America/Bogota')
       GROUP BY p.id, p.nombre ORDER BY cantidad DESC`,
      [tenantId]
    );
    const { rows: semana } = await client.query(
      `SELECT p.nombre, SUM(vd.cantidad) AS cantidad, SUM(vd.subtotal) AS total
       FROM ventas v
       JOIN ventas_detalle vd ON vd.venta_id = v.id
       JOIN productos p ON p.id = vd.producto_id
       WHERE v.tenant_id = $1 AND v.estatus = 'completada'
         AND v.created_at AT TIME ZONE 'America/Bogota' >= DATE_TRUNC('week', NOW() AT TIME ZONE 'America/Bogota')
       GROUP BY p.id, p.nombre ORDER BY cantidad DESC`,
      [tenantId]
    );
    return Response.json({ hoy, semana });
  }
  if (second === "pdf") {
    throw new HttpError(501, "No disponible");
  }
  throw new HttpError(404, "Recurso no encontrado");
}
