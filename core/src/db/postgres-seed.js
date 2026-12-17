export async function provisionTenant(client, subdomain, nombre) {
  const { rows } = await client.query(
    `INSERT INTO tenants (subdomain, nombre)
     VALUES ($1, $2)
     ON CONFLICT (subdomain) DO UPDATE SET nombre = EXCLUDED.nombre
     RETURNING id`,
    [subdomain, nombre]
  );
  return rows[0].id;
}

export async function seedDefaultPermissions(client) {
  const permisos = [
    ["productos_ver", "Ver productos"],
    ["productos_crear", "Crear productos"],
    ["productos_editar", "Editar productos"],
    ["productos_eliminar", "Eliminar productos"],
    ["clientes_ver", "Ver clientes"],
    ["clientes_crear", "Crear clientes"],
    ["clientes_editar", "Editar clientes"],
    ["clientes_eliminar", "Eliminar clientes"],
    ["stock_ver", "Ver stock"],
    ["stock_crear", "Crear movimientos de stock"],
    ["stock_editar", "Editar movimientos de stock"],
    ["stock_eliminar", "Eliminar movimientos de stock"],
    ["ventas_ver", "Ver ventas"],
    ["ventas_crear", "Crear ventas"],
    ["ventas_editar", "Editar ventas"],
    ["ventas_eliminar", "Eliminar ventas"],
    ["compras_ver", "Ver compras"],
    ["compras_crear", "Crear compras"],
    ["compras_editar", "Editar compras"],
    ["compras_eliminar", "Eliminar compras"],
    ["usuarios_ver", "Ver usuarios"],
    ["usuarios_crear", "Crear usuarios"],
    ["usuarios_editar", "Editar usuarios"],
    ["usuarios_eliminar", "Eliminar usuarios"],
    ["roles_ver", "Ver roles"],
    ["roles_crear", "Crear roles"],
    ["roles_editar", "Editar roles"],
    ["roles_eliminar", "Eliminar roles"],
    ["reportes_ver", "Ver reportes"],
    ["config_ver", "Ver configuración"],
    ["config_editar", "Editar configuración"],
    ["importar", "Importar datos"],
    ["importacion_ver", "Ver importaciones"],
    ["importacion_crear", "Crear importaciones"],
    ["importacion_editar", "Editar importaciones"],
    ["importacion_eliminar", "Eliminar importaciones"],
    ["exportar", "Exportar datos"],
    ["exportar_ver", "Ver exportaciones"],
    ["backup_crear", "Crear backups"],
    ["backup_restaurar", "Restaurar backups"],
    ["auditoria_ver", "Ver auditoría"],
  ];

  for (const [codigo, descripcion] of permisos) {
    await client.query(
      `INSERT INTO permisos (codigo, descripcion)
       VALUES ($1, $2)
       ON CONFLICT (codigo) DO NOTHING`,
      [codigo, descripcion]
    );
  }

  await client.query(`
    INSERT INTO rol_permisos (tenant_id, rol_id, permiso_id)
    SELECT r.tenant_id, r.id, p.id
    FROM roles r
    CROSS JOIN permisos p
    WHERE r.nombre = 'admin'
    ON CONFLICT DO NOTHING
  `);
}
