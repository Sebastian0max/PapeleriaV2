import { z } from "zod";
import { HttpError } from "./errors.js";
import { requirePermission } from "./permissions.js";

const roleSchema = z.object({
  nombre: z.string().min(2),
  permisos: z.array(z.string()).default([])
});

function normalizePermissionCodes(permisos) {
  return (permisos || []).map((permiso) => String(permiso).replace(":", "_"));
}

async function listRoles(client, tenantId) {
  const { rows } = await client.query(
    `SELECT r.*, COUNT(u.id)::INTEGER AS user_count
     FROM roles r
     LEFT JOIN users u ON u.rol_id = r.id AND u.tenant_id = $1
     WHERE r.tenant_id = $1
     GROUP BY r.id ORDER BY r.nombre`,
    [tenantId]
  );
  return rows;
}

async function listPermissions(client) {
  const { rows } = await client.query("SELECT * FROM permisos ORDER BY codigo");
  return rows;
}

async function insertPermissions(client, tenantId, roleId, permisos) {
  if (!permisos?.length) return;
  const { rows: permRows } = await client.query(
    "SELECT id FROM permisos WHERE codigo = ANY($1)",
    [normalizePermissionCodes(permisos)]
  );
  if (!permRows.length) return;
  const ids = permRows.map((perm) => String(perm.id));
  for (const permId of ids) {
    await client.query(
      "INSERT INTO rol_permisos (tenant_id, rol_id, permiso_id) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING",
      [tenantId, roleId, permId]
    );
  }
}

async function createRole(client, tenantId, { nombre, permisos }) {
  const { rows } = await client.query(
    "INSERT INTO roles (tenant_id, nombre) VALUES ($1, $2) RETURNING *",
    [tenantId, nombre]
  );
  await insertPermissions(client, tenantId, rows[0].id, permisos);
  return rows[0];
}

async function updateRole(client, tenantId, id, { nombre, permisos }) {
  const { rows } = await client.query(
    "UPDATE roles SET nombre = $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3 RETURNING *",
    [nombre, id, tenantId]
  );
  if (!rows[0]) throw new HttpError(404, "Rol no encontrado");
  if (permisos) {
    await client.query(
      "DELETE FROM rol_permisos WHERE rol_id = $1 AND tenant_id = $2",
      [id, tenantId]
    );
    await insertPermissions(client, tenantId, id, permisos);
  }
  return rows[0];
}

async function parseJson(request) {
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, "Los datos enviados no son válidos.");
  }
}

export async function handleRoles(request, env, client, tenantId, segments) {
  const method = request.method;
  const [first] = segments;

  if (method === "GET" && segments.length === 0) {
    await requirePermission(request, env, client, tenantId, "roles", "ver", { adminOnly: true });
    return Response.json({ roles: await listRoles(client, tenantId), permissions: await listPermissions(client) });
  }
  if (method === "POST" && segments.length === 0) {
    await requirePermission(request, env, client, tenantId, "roles", "crear", { adminOnly: true });
    const input = roleSchema.parse(await parseJson(request));
    return Response.json({ role: await createRole(client, tenantId, input) });
  }
  if (method === "PUT" && first) {
    await requirePermission(request, env, client, tenantId, "roles", "editar", { adminOnly: true });
    const input = roleSchema.parse(await parseJson(request));
    return Response.json({ role: await updateRole(client, tenantId, first, input) });
  }
  throw new HttpError(404, "Recurso no encontrado");
}
