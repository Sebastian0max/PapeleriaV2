import * as XLSX from "xlsx";
import { getDb } from "../db/connection.js";
import { generateProductosPDF, generateVentasPDF } from "../services/pdf-service.js";

async function queryAll(client, tenantId, sql, params) {
  if (client) { const { rows } = await client.query(sql, params); return rows; }
  return getDb().prepare(sql).all(...params);
}

export async function exportRoutes(app) {
  app.get("/productos", { preHandler: [app.requirePermission("exportar", "ver")] }, async (request, reply) => {
    const productos = await queryAll(request.client, request.tenantId,
      request.client
        ? `SELECT p.id, p.nombre, p.stock AS cantidad_stock, p.precio_venta AS precio, p.stock_minimo, p.codigo AS codigo_barras, NULL AS sku, NULL AS categoria FROM productos p WHERE p.tenant_id = $1 ORDER BY p.nombre`
        : `SELECT p.id, p.nombre, p.cantidad_stock, p.precio, p.stock_minimo, p.codigo_barras, p.sku, p.categoria FROM productos p WHERE p.en_papelera = 0 ORDER BY p.nombre`,
      request.client ? [request.tenantId] : []
    );
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(productos.map(p => ({
      ID: p.id, Nombre: p.nombre, Stock: p.cantidad_stock, Precio: p.precio,
      "Stock Minimo": p.stock_minimo, "Codigo Barras": p.codigo_barras,
      SKU: p.sku, "Categoria": p.categoria
    })));
    XLSX.utils.book_append_sheet(wb, ws, "Productos");
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
    return reply.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("Content-Disposition", "attachment; filename=productos.xlsx").send(buf);
  });

  app.get("/ventas", { preHandler: [app.requirePermission("exportar", "ver")] }, async (request, reply) => {
    const ventas = await queryAll(request.client, request.tenantId,
      request.client
        ? `SELECT v.id, v.folio, p.nombre AS producto, vd.cantidad, vd.precio_unitario, vd.subtotal AS total, v.created_at AS fecha, u.nombre AS vendedor FROM ventas v JOIN ventas_detalle vd ON vd.venta_id = v.id JOIN productos p ON p.id = vd.producto_id LEFT JOIN users u ON u.id = v.user_id WHERE v.tenant_id = $1 AND v.estatus = 'completada' ORDER BY v.created_at DESC`
        : `SELECT v.id, p.nombre AS producto, v.cantidad, v.precio_unitario, v.total, v.fecha, u.usuario AS vendedor FROM ventas v JOIN productos p ON p.id = v.producto_id LEFT JOIN usuarios u ON u.id = v.usuario_id WHERE v.anulada = 0 ORDER BY v.fecha DESC`,
      request.client ? [request.tenantId] : []
    );
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(ventas.map(v => ({
      ID: v.id, Producto: v.producto, Cantidad: v.cantidad,
      "Precio Unitario": v.precio_unitario, Total: v.total,
      Fecha: v.fecha, Vendedor: v.vendedor
    })));
    XLSX.utils.book_append_sheet(wb, ws, "Ventas");
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
    return reply.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("Content-Disposition", "attachment; filename=ventas.xlsx").send(buf);
  });

  app.get("/reportes", { preHandler: [app.requirePermission("exportar", "ver")] }, async (request, reply) => {
    const hoy = new Date().toISOString().split("T")[0];
    const semana = new Date(Date.now() - 7 * 864e5).toISOString().split("T")[0];
    let ventasHoy, ventasSemana;
    if (request.client) {
      const { rows: r1 } = await request.client.query(
        `SELECT p.nombre, SUM(vd.cantidad) AS cantidad, SUM(vd.subtotal) AS total FROM ventas v JOIN ventas_detalle vd ON vd.venta_id = v.id JOIN productos p ON p.id = vd.producto_id WHERE v.tenant_id = $2 AND v.estatus = 'completada' AND date(v.created_at) = $1 GROUP BY p.id, p.nombre ORDER BY cantidad DESC`,
        [hoy, request.tenantId]
      );
      ventasHoy = r1;
      const { rows: r2 } = await request.client.query(
        `SELECT p.nombre, SUM(vd.cantidad) AS cantidad, SUM(vd.subtotal) AS total FROM ventas v JOIN ventas_detalle vd ON vd.venta_id = v.id JOIN productos p ON p.id = vd.producto_id WHERE v.tenant_id = $2 AND v.estatus = 'completada' AND date(v.created_at) >= $1 GROUP BY p.id, p.nombre ORDER BY cantidad DESC`,
        [semana, request.tenantId]
      );
      ventasSemana = r2;
    } else {
      const db = getDb();
      ventasHoy = db.prepare(`SELECT p.nombre, SUM(v.cantidad) AS cantidad, SUM(v.total) AS total FROM ventas v JOIN productos p ON p.id = v.producto_id WHERE v.anulada = 0 AND date(v.fecha) = ? GROUP BY p.id ORDER BY cantidad DESC`).all(hoy);
      ventasSemana = db.prepare(`SELECT p.nombre, SUM(v.cantidad) AS cantidad, SUM(v.total) AS total FROM ventas v JOIN productos p ON p.id = v.producto_id WHERE v.anulada = 0 AND date(v.fecha) >= ? GROUP BY p.id ORDER BY cantidad DESC`).all(semana);
    }
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(ventasHoy), "Hoy");
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(ventasSemana), "Semana");
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
    return reply.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("Content-Disposition", "attachment; filename=reportes.xlsx").send(buf);
  });

  app.get("/productos/pdf", { preHandler: [app.requirePermission("exportar", "ver")] }, async (request, reply) => {
    const productos = await queryAll(request.client, request.tenantId,
      request.client
        ? `SELECT p.id, p.nombre, p.stock AS cantidad_stock, p.precio_venta AS precio, p.precio_compra AS costo FROM productos p WHERE p.tenant_id = $1 ORDER BY p.nombre`
        : `SELECT p.id, p.nombre, p.cantidad_stock, p.precio, p.costo FROM productos p WHERE p.en_papelera = 0 ORDER BY p.nombre`,
      request.client ? [request.tenantId] : []
    );
    const buf = await generateProductosPDF(productos);
    return reply.type("application/pdf")
      .header("Content-Disposition", "attachment; filename=productos.pdf").send(buf);
  });

  app.get("/ventas/pdf", { preHandler: [app.requirePermission("exportar", "ver")] }, async (request, reply) => {
    const ventas = await queryAll(request.client, request.tenantId,
      request.client
        ? `SELECT v.id, p.nombre AS producto, vd.cantidad, vd.precio_unitario, vd.subtotal AS total, TO_CHAR(v.created_at, 'YYYY-MM-DD HH24:MI') AS fecha FROM ventas v JOIN ventas_detalle vd ON vd.venta_id = v.id JOIN productos p ON p.id = vd.producto_id WHERE v.tenant_id = $1 AND v.estatus = 'completada' ORDER BY v.created_at DESC LIMIT 500`
        : `SELECT v.id, p.nombre AS producto, v.cantidad, v.precio_unitario, v.total, v.fecha FROM ventas v JOIN productos p ON p.id = v.producto_id WHERE v.anulada = 0 ORDER BY v.fecha DESC LIMIT 500`,
      request.client ? [request.tenantId] : []
    );
    const buf = await generateVentasPDF(ventas);
    return reply.type("application/pdf")
      .header("Content-Disposition", "attachment; filename=ventas.pdf").send(buf);
  });

  app.get("/ganancias", { preHandler: [app.requirePermission("exportar", "ver")] }, async (request, reply) => {
    const periodo = request.query.periodo || "dia";
    const hoy = new Date().toISOString().split("T")[0];
    const inicio = periodo === "semana" ? new Date(Date.now() - 7 * 864e5).toISOString().split("T")[0]
      : periodo === "mes" ? new Date(Date.now() - 30 * 864e5).toISOString().split("T")[0] : hoy;
    const ganancias = await queryAll(request.client, request.tenantId,
      request.client
        ? `SELECT p.nombre, p.precio_compra::NUMERIC AS costo, vd.precio_unitario, SUM(vd.cantidad) AS cantidad, SUM(vd.subtotal) AS total FROM ventas v JOIN ventas_detalle vd ON vd.venta_id = v.id JOIN productos p ON p.id = vd.producto_id WHERE v.tenant_id = $3 AND v.estatus = 'completada' AND date(v.created_at) >= $1 AND date(v.created_at) <= $2 GROUP BY p.id, p.nombre, p.precio_compra, vd.precio_unitario ORDER BY p.nombre`
        : `SELECT p.nombre, p.costo, v.precio_unitario, SUM(v.cantidad) AS cantidad, SUM(v.total) AS total FROM ventas v JOIN productos p ON p.id = v.producto_id WHERE v.anulada = 0 AND date(v.fecha) >= ? AND date(v.fecha) <= ? GROUP BY p.id ORDER BY p.nombre`,
      request.client ? [inicio, hoy, request.tenantId] : [inicio, hoy]
    );
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(ganancias.map(g => ({
      Producto: g.nombre, Costo: g.costo, "Precio Venta": g.precio_unitario,
      Cantidad: g.cantidad, "Venta Total": g.total,
      "Costo Total": g.costo * g.cantidad,
      Ganancia: g.total - g.costo * g.cantidad
    })));
    XLSX.utils.book_append_sheet(wb, ws, "Ganancias");
    const buf = XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
    return reply.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
      .header("Content-Disposition", "attachment; filename=ganancias.xlsx").send(buf);
  });
}
