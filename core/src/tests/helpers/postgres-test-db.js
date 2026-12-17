import bcrypt from "bcryptjs";

export const TEST_DATABASE_URL = "postgres://postgres:papdev@127.0.0.1:55432/papeleria_dev";

process.env.SUPABASE_DATABASE_URL = TEST_DATABASE_URL;
process.env.DATABASE_URL = TEST_DATABASE_URL;
process.env.PG_SSL = "0";
process.env.JWT_SECRET = "integration-secret";

const TABLES = [
  "ventas_detalle",
  "ventas",
  "compras_detalle",
  "compras",
  "transactions",
  "audit_log",
  "backups",
  "rol_permisos",
  "roles",
  "users",
  "productos",
  "clientes",
  "permisos",
  "tenants"
];

export async function resetTestDb() {
  const [{ getPool }, { schemaSQL }, { rlsSQL }, { seedDefaultPermissions }] = await Promise.all([
    import("../../db/postgres-connection.js"),
    import("../../db/postgres-schema.js"),
    import("../../db/postgres-rls.js"),
    import("../../db/postgres-seed.js")
  ]);
  const pool = getPool();
  await pool.query(schemaSQL);
  await pool.query(`TRUNCATE TABLE ${TABLES.join(", ")} RESTART IDENTITY CASCADE`);
  await pool.query(rlsSQL);
  await seedDefaultPermissions(pool);

  const { rows: tenantRows } = await pool.query(
    `INSERT INTO tenants (subdomain, nombre) VALUES ('app', 'Papelería Test') RETURNING id`
  );
  const tenantId = tenantRows[0].id;

  const { rows: permissionRows } = await pool.query("SELECT id, codigo FROM permisos");
  const permissionsByCode = new Map(permissionRows.map((row) => [row.codigo, row.id]));
  const adminCodes = permissionRows.map((row) => row.codigo);
  const sellerCodes = ["productos_ver", "ventas_ver", "ventas_crear"];

  const { rows: roleRows } = await pool.query(
    `INSERT INTO roles (tenant_id, nombre, descripcion)
     VALUES ($1, 'admin', 'Administrador'), ($1, 'vendedor', 'Vendedor')
     RETURNING id, nombre`,
    [tenantId]
  );
  const roleIds = new Map(roleRows.map((row) => [row.nombre, row.id]));

  for (const [nombre, codes] of [["admin", adminCodes], ["vendedor", sellerCodes]]) {
    for (const code of codes) {
      await pool.query(
        `INSERT INTO rol_permisos (tenant_id, rol_id, permiso_id)
         VALUES ($1, $2, $3)
         ON CONFLICT DO NOTHING`,
        [tenantId, roleIds.get(nombre), permissionsByCode.get(code)]
      );
    }
  }

  const passwordHash = bcrypt.hashSync("clave123", 10);
  const { rows: userRows } = await pool.query(
    `INSERT INTO users (tenant_id, username, password_hash, nombre, rol_id)
     VALUES ($1, 'admin', $2, 'Admin', $3), ($1, 'vendedor', $2, 'Vendedor', $4)
     RETURNING id, username`,
    [tenantId, passwordHash, roleIds.get("admin"), roleIds.get("vendedor")]
  );
  const userIds = new Map(userRows.map((row) => [row.username, row.id]));

  return {
    pool,
    tenantId,
    roleIds,
    userIds,
    adminCodes,
    sellerCodes
  };
}

export async function resetRawTestDb() {
  const { closePool, getPool } = await import("../../db/postgres-connection.js");
  await closePool();
  const pool = getPool();
  await pool.query("DROP SCHEMA IF EXISTS app CASCADE");
  await pool.query("DROP SCHEMA public CASCADE");
  await pool.query("CREATE SCHEMA public");
  return pool;
}

export async function closeTestDb() {
  const { closePool } = await import("../../db/postgres-connection.js");
  await closePool();
}
