import postgres from "postgres";
import { schemaSQL } from "../../../core/src/db/postgres-schema.js";
import { rlsSQL } from "../../../core/src/db/postgres-rls.js";
import { seedDefaultPermissions, seedDefaultRoles } from "../../../core/src/db/postgres-seed.js";
import { hashPassword, signToken } from "../../src/auth.js";
import worker from "../../src/worker.js";

export const DATABASE_URL = "postgres://postgres:papdev@127.0.0.1:55432/papeleria_dev";
export const JWT_SECRET = "test-secret-de-al-menos-32-caracteres-123456";

const TABLES = [
  "login_rate_limits",
  "import_previews",
  "audit_log",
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

function adapter(sql) {
  return {
    async query(text, params = []) {
      const rows = await sql.unsafe(text, params);
      return { rows: [...rows], rowCount: rows.count ?? rows.length };
    }
  };
}

export async function resetWorkerDb() {
  const sql = postgres(DATABASE_URL, { max: 1, prepare: false });
  await sql.unsafe(schemaSQL);
  await sql.unsafe(`TRUNCATE TABLE ${TABLES.join(", ")} RESTART IDENTITY CASCADE`);
  await sql.unsafe(rlsSQL);
  const client = adapter(sql);
  await seedDefaultPermissions(client);

  const [tenant] = await sql`INSERT INTO tenants (subdomain, nombre) VALUES ('app', 'Papelería Worker Test') RETURNING id`;
  const tenantId = tenant.id;
  await seedDefaultRoles(client, tenantId);

  const permissionRows = await sql`SELECT id, codigo FROM permisos`;
  const permissionsByCode = new Map(permissionRows.map((row) => [row.codigo, row.id]));
  const roleRows = await sql`SELECT id, nombre FROM roles WHERE tenant_id = ${tenantId}`;
  const roleIds = new Map(roleRows.map((row) => [row.nombre, row.id]));
  const adminCodes = permissionRows.map((row) => row.codigo);
  const sellerCodes = ["productos_ver", "ventas_ver", "ventas_crear"];

  for (const [roleName, codes] of [["admin", adminCodes], ["vendedor", sellerCodes]]) {
    for (const code of codes) {
      await sql`INSERT INTO rol_permisos (tenant_id, rol_id, permiso_id) VALUES (${tenantId}, ${roleIds.get(roleName)}, ${permissionsByCode.get(code)}) ON CONFLICT DO NOTHING`;
    }
  }

  const passwordHash = await hashPassword("clave123", 10);
  const users = [];
  for (const [username, nombre, roleName] of [["admin", "Admin", "admin"], ["vendedor", "Vendedor", "vendedor"]]) {
    const [user] = await sql`INSERT INTO users (tenant_id, username, password_hash, nombre, rol_id) VALUES (${tenantId}, ${username}, ${passwordHash}, ${nombre}, ${roleIds.get(roleName)}) RETURNING id, username`;
    users.push(user);
  }

  const env = {
    HYPERDRIVE: { connectionString: DATABASE_URL },
    JWT_SECRET,
    TENANT_ID: tenantId
  };

  return {
    sql,
    tenantId,
    env,
    adminId: users.find((user) => user.username === "admin").id,
    sellerId: users.find((user) => user.username === "vendedor").id
  };
}

export async function tokenFor(state, role) {
  const isAdmin = role === "admin";
  return signToken(
    {
      id: isAdmin ? state.adminId : state.sellerId,
      usuario: role,
      rol: role,
      tenant_id: state.tenantId
    },
    JWT_SECRET
  );
}

export async function callWorker(state, path, { method = "GET", role, token, body } = {}) {
  const headers = {};
  const authToken = token || (role ? await tokenFor(state, role) : "");
  if (authToken) headers.authorization = `Bearer ${authToken}`;
  if (body !== undefined) headers["content-type"] = "application/json";
  const request = new Request(`http://worker.test${path.startsWith("/api") ? path : `/api${path}`}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const response = await worker.fetch(request, state.env, {});
  const text = await response.text();
  let parsed = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = text;
  }
  return { status: response.status, body: parsed };
}

export async function insertProduct(state, { nombre, codigo, stock, stockMinimo = 1, precio = 1000, costo = 200 }) {
  const [row] = await state.sql`
    INSERT INTO productos (tenant_id, codigo, nombre, precio_compra, precio_venta, stock, stock_minimo)
    VALUES (${state.tenantId}, ${codigo || null}, ${nombre}, ${costo}, ${precio}, ${stock}, ${stockMinimo})
    RETURNING id`;
  return row.id;
}
