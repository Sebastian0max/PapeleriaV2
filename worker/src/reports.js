import { HttpError } from "./errors.js";
import { requirePermission } from "./permissions.js";

const SALE_FILTER = "v.estatus = 'completada'";
const LOCAL = "AT TIME ZONE 'America/Bogota'";
const DAY_START = `DATE_TRUNC('day', NOW() ${LOCAL})`;
const WEEK_START = `DATE_TRUNC('week', NOW() ${LOCAL})`;
const MONTH_START = `DATE_TRUNC('month', NOW() ${LOCAL})`;

function periodStart(periodo) {
  return periodo === "dia" ? DAY_START : periodo === "semana" ? WEEK_START : MONTH_START;
}

function periodoDe(request) {
  const periodo = new URL(request.url).searchParams.get("periodo");
  return ["dia", "semana", "mes"].includes(periodo) ? periodo : "mes";
}

async function getStockReport(client, tenantId) {
  const totals = await client.query(
    `SELECT COUNT(*)::INTEGER AS total_productos,
            COALESCE(SUM(stock), 0) AS stock_total,
            COUNT(*) FILTER (WHERE stock <= GREATEST(stock_minimo, 5) AND activo = TRUE)::INTEGER AS productos_bajos
     FROM productos WHERE tenant_id = $1 AND activo = TRUE`,
    [tenantId]
  );
  const ventasDiaTop = await client.query(
    `SELECT p.id, p.nombre, SUM(vd.cantidad)::INTEGER AS cantidad, COALESCE(SUM(vd.subtotal), 0)::NUMERIC(14,2) AS ingresos
     FROM ventas_detalle vd JOIN ventas v ON v.id = vd.venta_id JOIN productos p ON p.id = vd.producto_id
     WHERE vd.tenant_id = $1 AND v.created_at ${LOCAL} >= ${DAY_START} AND ${SALE_FILTER}
     GROUP BY p.id, p.nombre ORDER BY cantidad DESC LIMIT 5`,
    [tenantId]
  );
  const ingresos = await client.query(
    `SELECT COALESCE(SUM(vd.subtotal) FILTER (WHERE v.created_at ${LOCAL} >= ${DAY_START}), 0)::NUMERIC(14,2) AS dia,
            COALESCE(SUM(vd.subtotal) FILTER (WHERE v.created_at ${LOCAL} >= ${WEEK_START}), 0)::NUMERIC(14,2) AS semana,
            COALESCE(SUM(vd.subtotal) FILTER (WHERE v.created_at ${LOCAL} >= ${MONTH_START}), 0)::NUMERIC(14,2) AS mes
     FROM ventas_detalle vd JOIN ventas v ON v.id = vd.venta_id
     WHERE vd.tenant_id = $1 AND ${SALE_FILTER}`,
    [tenantId]
  );
  const ventasDiaDetalle = await client.query(
    `SELECT p.id, p.nombre, SUM(vd.cantidad)::INTEGER AS cantidad
     FROM ventas_detalle vd JOIN ventas v ON v.id = vd.venta_id JOIN productos p ON p.id = vd.producto_id
     WHERE vd.tenant_id = $1 AND v.created_at ${LOCAL} >= ${DAY_START} AND ${SALE_FILTER}
     GROUP BY p.id, p.nombre ORDER BY p.nombre`,
    [tenantId]
  );
  const ventasSemanaTop = await client.query(
    `SELECT p.id, p.nombre, SUM(vd.cantidad)::INTEGER AS cantidad, COALESCE(SUM(vd.subtotal), 0)::NUMERIC(14,2) AS ingresos
     FROM ventas_detalle vd JOIN ventas v ON v.id = vd.venta_id JOIN productos p ON p.id = vd.producto_id
     WHERE vd.tenant_id = $1 AND v.created_at ${LOCAL} >= ${WEEK_START} AND ${SALE_FILTER}
     GROUP BY p.id, p.nombre ORDER BY cantidad DESC LIMIT 5`,
    [tenantId]
  );
  const ventasMesTop = await client.query(
    `SELECT p.id, p.nombre, SUM(vd.cantidad)::INTEGER AS cantidad, COALESCE(SUM(vd.subtotal), 0)::NUMERIC(14,2) AS ingresos
     FROM ventas_detalle vd JOIN ventas v ON v.id = vd.venta_id JOIN productos p ON p.id = vd.producto_id
     WHERE vd.tenant_id = $1 AND v.created_at ${LOCAL} >= ${MONTH_START} AND ${SALE_FILTER}
     GROUP BY p.id, p.nombre ORDER BY cantidad DESC LIMIT 5`,
    [tenantId]
  );
  const menosVendidosSemana = await client.query(
    `SELECT p.id, p.nombre,
            COALESCE(SUM(CASE WHEN ${SALE_FILTER} THEN vd.cantidad ELSE 0 END), 0)::INTEGER AS vendidos
     FROM productos p
     LEFT JOIN ventas_detalle vd ON vd.producto_id = p.id AND vd.tenant_id = p.tenant_id
     LEFT JOIN ventas v ON v.id = vd.venta_id AND v.tenant_id = p.tenant_id AND v.created_at ${LOCAL} >= ${WEEK_START}
     WHERE p.tenant_id = $1 AND p.activo = TRUE AND p.stock > 0
     GROUP BY p.id, p.nombre ORDER BY vendidos ASC, p.nombre ASC LIMIT 5`,
    [tenantId]
  );
  const menosVendidosMes = await client.query(
    `SELECT p.id, p.nombre,
            COALESCE(SUM(CASE WHEN ${SALE_FILTER} THEN vd.cantidad ELSE 0 END), 0)::INTEGER AS vendidos
     FROM productos p
     LEFT JOIN ventas_detalle vd ON vd.producto_id = p.id AND vd.tenant_id = p.tenant_id
     LEFT JOIN ventas v ON v.id = vd.venta_id AND v.tenant_id = p.tenant_id AND v.created_at ${LOCAL} >= ${MONTH_START}
     WHERE p.tenant_id = $1 AND p.activo = TRUE AND p.stock > 0
     GROUP BY p.id, p.nombre ORDER BY vendidos ASC, p.nombre ASC LIMIT 5`,
    [tenantId]
  );
  const agotados = await client.query(
    "SELECT id, nombre, stock AS cantidad_stock FROM productos WHERE tenant_id = $1 AND activo = TRUE AND stock <= 0 ORDER BY nombre",
    [tenantId]
  );
  const bajoStock = await client.query(
    "SELECT id, nombre, stock AS cantidad_stock FROM productos WHERE tenant_id = $1 AND activo = TRUE AND stock > 0 AND stock <= GREATEST(stock_minimo, 5) ORDER BY nombre",
    [tenantId]
  );

  const inr = ingresos.rows[0] || {};
  return {
    ...totals.rows[0],
    ventasDia: { top: ventasDiaTop.rows, ingresos: Number(inr.dia) || 0 },
    ventasDiaDetalle: ventasDiaDetalle.rows,
    ventasSemana: { top: ventasSemanaTop.rows, ingresos: Number(inr.semana) || 0 },
    ventasMes: { top: ventasMesTop.rows, ingresos: Number(inr.mes) || 0 },
    menosVendidosSemana: menosVendidosSemana.rows,
    menosVendidosMes: menosVendidosMes.rows,
    agotados: agotados.rows,
    bajoStock: bajoStock.rows
  };
}

async function getProfitReport(client, tenantId, periodo) {
  const start = periodStart(periodo);
  const summaryRes = await client.query(
    `SELECT COALESCE(SUM(vd.subtotal - (vd.cantidad * COALESCE(NULLIF(vd.costo_unitario, 0), p.precio_compra))), 0)::NUMERIC(14,2) AS "totalGanancia",
            COALESCE(SUM(vd.subtotal), 0)::NUMERIC(14,2) AS "totalIngresos",
            COALESCE(SUM(vd.cantidad * COALESCE(NULLIF(vd.costo_unitario, 0), p.precio_compra)), 0)::NUMERIC(14,2) AS "totalCosto"
     FROM ventas_detalle vd
     JOIN productos p ON p.id = vd.producto_id
     JOIN ventas v ON v.id = vd.venta_id
     WHERE vd.tenant_id = $1 AND v.created_at ${LOCAL} >= ${start} AND ${SALE_FILTER}`,
    [tenantId]
  );
  const productsRes = await client.query(
    `SELECT p.id, p.nombre,
            COALESCE(NULLIF(vd.costo_unitario, 0), p.precio_compra)::NUMERIC(12,2) AS costo,
            ROUND(SUM(vd.subtotal) / NULLIF(SUM(vd.cantidad), 0), 2)::NUMERIC(12,2) AS precio,
            SUM(vd.cantidad)::NUMERIC(12,2) AS cantidad_vendida,
            COALESCE(SUM(vd.subtotal - (vd.cantidad * COALESCE(NULLIF(vd.costo_unitario, 0), p.precio_compra))), 0)::NUMERIC(14,2) AS ganancia_total,
            COALESCE(SUM(vd.subtotal), 0)::NUMERIC(14,2) AS ingresos,
            CASE WHEN SUM(vd.subtotal) > 0
              THEN ROUND((SUM(vd.subtotal - (vd.cantidad * COALESCE(NULLIF(vd.costo_unitario, 0), p.precio_compra))) * 100.0 / SUM(vd.subtotal))::NUMERIC, 1)
              ELSE 0 END AS margen
     FROM ventas_detalle vd
     JOIN productos p ON p.id = vd.producto_id
     JOIN ventas v ON v.id = vd.venta_id
     WHERE vd.tenant_id = $1 AND v.created_at ${LOCAL} >= ${start} AND ${SALE_FILTER}
     GROUP BY p.id, p.nombre, COALESCE(NULLIF(vd.costo_unitario, 0), p.precio_compra)
     ORDER BY ganancia_total DESC`,
    [tenantId]
  );
  const estimatedRes = await client.query(
    `SELECT EXISTS (
       SELECT 1 FROM ventas_detalle vd
       JOIN ventas v ON v.id = vd.venta_id
       WHERE vd.tenant_id = $1 AND v.created_at ${LOCAL} >= ${start} AND ${SALE_FILTER}
         AND COALESCE(vd.costo_unitario, 0) = 0
     ) AS estimados`,
    [tenantId]
  );

  const summary = summaryRes.rows[0] || {};
  const products = (productsRes.rows || []).map((row) => ({
    ...row,
    ganancia_unitaria: Number(row.precio) - Number(row.costo)
  }));

  return {
    totalGanancia: Number(summary.totalGanancia) || 0,
    totalIngresos: Number(summary.totalIngresos) || 0,
    totalCosto: Number(summary.totalCosto) || 0,
    costosEstimados: Boolean(estimatedRes.rows[0]?.estimados),
    products
  };
}

async function getProfitEvolution(client, tenantId, periodo) {
  const start = periodStart(periodo);
  const { rows } = await client.query(
    `SELECT to_char(DATE(v.created_at ${LOCAL}), 'YYYY-MM-DD') AS dia,
            COALESCE(SUM(vd.subtotal - (vd.cantidad * COALESCE(NULLIF(vd.costo_unitario, 0), p.precio_compra))), 0) AS ganancia
     FROM ventas_detalle vd
     JOIN productos p ON p.id = vd.producto_id
     JOIN ventas v ON v.id = vd.venta_id
     WHERE vd.tenant_id = $1 AND v.created_at ${LOCAL} >= ${start} AND ${SALE_FILTER}
     GROUP BY to_char(DATE(v.created_at ${LOCAL}), 'YYYY-MM-DD') ORDER BY dia`,
    [tenantId]
  );
  return rows.map((row) => ({ dia: String(row.dia), ganancia: String(row.ganancia) }));
}

export async function handleReports(request, env, client, tenantId, segments) {
  if (request.method !== "GET") throw new HttpError(404, "Recurso no encontrado");
  await requirePermission(request, env, client, tenantId, "reportes", "ver");

  if (segments.length === 1 && segments[0] === "stock") {
    return Response.json(await getStockReport(client, tenantId));
  }
  if (segments.length === 1 && segments[0] === "ganancias") {
    return Response.json(await getProfitReport(client, tenantId, periodoDe(request)));
  }
  if (segments.length === 2 && segments[0] === "ganancias" && segments[1] === "evolucion") {
    return Response.json(await getProfitEvolution(client, tenantId, periodoDe(request)));
  }
  throw new HttpError(404, "Recurso no encontrado");
}
