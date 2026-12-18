import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";

const SELLER_PERMISSIONS = ["productos_ver", "ventas_ver", "ventas_crear"];
const INVENTORY_PERMISSIONS = [
  "productos_ver",
  "productos_crear",
  "productos_editar",
  "stock_ver",
  "stock_crear",
  "stock_editar",
  "reportes_ver"
];

export async function provisionTenant(client, subdomain, nombre) {
  const { rows } = await client.query(
    `INSERT INTO tenants (subdomain, nombre)
     VALUES ($1, $2)
     ON CONFLICT (subdomain) DO UPDATE SET nombre = EXCLUDED.nombre
     RETURNING id`,
    [subdomain, nombre]
  );
  const tenantId = rows[0].id;

  await seedDefaultRoles(client, tenantId);

  const { rows: existingUsers } = await client.query(
    "SELECT 1 FROM users WHERE tenant_id = $1 LIMIT 1",
    [tenantId]
  );
  if (existingUsers.length === 0) {
    const { rows: adminRoles } = await client.query(
      "SELECT id FROM roles WHERE tenant_id = $1 AND nombre = 'admin'",
      [tenantId]
    );
    const username = process.env.DEFAULT_ADMIN_USERNAME || "admin";
    const generatedPassword = !process.env.DEFAULT_ADMIN_PASSWORD;
    const password = process.env.DEFAULT_ADMIN_PASSWORD || randomBytes(18).toString("base64url");
    const passwordHash = bcrypt.hashSync(password, 10);
    const inserted = await client.query(
      `INSERT INTO users (tenant_id, username, password_hash, nombre, rol_id)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (tenant_id, username) DO NOTHING`,
      [tenantId, username, passwordHash, "Administrador", adminRoles[0]?.id || null]
    );
    if (generatedPassword && inserted.rowCount > 0) {
      console.log(`[bootstrap] Contraseña inicial para ${username}: ${password} Guárdala; no se volverá a mostrar.`);
    }
  }

  return tenantId;
}

export async function seedDefaultRoles(client, tenantId) {
  await client.query(
    `INSERT INTO roles (tenant_id, nombre, descripcion)
     VALUES ($1, 'admin', 'Administrador'),
            ($1, 'vendedor', 'Vendedor'),
            ($1, 'inventario', 'Inventario')
     ON CONFLICT (tenant_id, nombre) DO UPDATE SET descripcion = EXCLUDED.descripcion`,
    [tenantId]
  );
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
    ["auditoria_ver", "Ver auditoría"]
  ];

  for (const [codigo, descripcion] of permisos) {
    await client.query(
      `INSERT INTO permisos (codigo, descripcion)
       VALUES ($1, $2)
       ON CONFLICT (codigo) DO NOTHING`,
      [codigo, descripcion]
    );
  }

  await assignPermissionsToRole(client, "admin", permisos.map(([codigo]) => codigo));
  await assignPermissionsToRole(client, "vendedor", SELLER_PERMISSIONS);
  await assignPermissionsToRole(client, "inventario", INVENTORY_PERMISSIONS);
}

async function assignPermissionsToRole(client, roleName, codes) {
  await client.query(
    `INSERT INTO rol_permisos (tenant_id, rol_id, permiso_id)
     SELECT r.tenant_id, r.id, p.id
     FROM roles r
     JOIN permisos p ON p.codigo = ANY($2)
     WHERE r.nombre = $1
     ON CONFLICT DO NOTHING`,
    [roleName, codes]
  );
}
