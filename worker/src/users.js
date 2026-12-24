import { z } from "zod";
import { hashPassword } from "./auth.js";
import { HttpError } from "./errors.js";
import { requirePermission } from "./permissions.js";

const userSchema = z.object({
  usuario: z.string().min(2),
  password: z.string().min(6).optional(),
  rol_id: z.union([z.number().int().positive(), z.string().min(1)]),
  activo: z.boolean().default(true)
});

const createSchema = userSchema.extend({
  password: z.string().min(6)
});

async function listUsers(client, tenantId) {
  const { rows } = await client.query(
    `SELECT u.id, u.username AS usuario, u.activo, u.created_at AS creado_en, u.rol_id, r.nombre AS rol
     FROM users u
     LEFT JOIN roles r ON r.id = u.rol_id
     WHERE u.tenant_id = $1
     ORDER BY u.username`,
    [tenantId]
  );
  return rows;
}

async function userView(client, id) {
  const { rows } = await client.query(
    `SELECT u.id, u.username AS usuario, u.activo, u.rol_id, r.nombre AS rol
     FROM users u JOIN roles r ON r.id = u.rol_id
     WHERE u.id = $1`,
    [id]
  );
  return rows[0];
}

async function createUser(client, tenantId, { usuario, password, rol_id }) {
  const { rows: role } = await client.query(
    "SELECT * FROM roles WHERE id = $1 AND tenant_id = $2",
    [rol_id, tenantId]
  );
  if (!role[0]) throw new HttpError(400, "Rol no encontrado");
  const hash = await hashPassword(password, 10);
  const { rows } = await client.query(
    `INSERT INTO users (tenant_id, username, password_hash, nombre, rol_id)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id`,
    [tenantId, usuario, hash, usuario, rol_id]
  );
  return userView(client, rows[0].id);
}

async function updateUser(client, tenantId, id, { usuario, password, rol_id, activo }, currentUserId) {
  const { rows: existing } = await client.query(
    "SELECT * FROM users WHERE id = $1 AND tenant_id = $2",
    [id, tenantId]
  );
  if (!existing[0]) throw new HttpError(404, "Usuario no encontrado");
  if (String(id) === String(currentUserId) && activo === false) {
    throw new HttpError(409, "No puedes desactivar tu propio usuario");
  }
  const { rows: role } = await client.query(
    "SELECT * FROM roles WHERE id = $1 AND tenant_id = $2",
    [rol_id, tenantId]
  );
  if (!role[0]) throw new HttpError(400, "Rol no encontrado");
  if (String(id) === String(currentUserId) && role[0].nombre !== "admin") {
    throw new HttpError(409, "No puedes quitarte el rol admin a ti mismo");
  }
  if (password) {
    const hash = await hashPassword(password, 10);
    await client.query(
      `UPDATE users SET username = $1, password_hash = $2, rol_id = $3, activo = $4, updated_at = NOW()
       WHERE id = $5 AND tenant_id = $6`,
      [usuario, hash, rol_id, activo, id, tenantId]
    );
  } else {
    await client.query(
      `UPDATE users SET username = $1, rol_id = $2, activo = $3, updated_at = NOW()
       WHERE id = $4 AND tenant_id = $5`,
      [usuario, rol_id, activo, id, tenantId]
    );
  }
  return userView(client, id);
}

async function deactivateUser(client, tenantId, id, currentUserId) {
  if (String(id) === String(currentUserId)) {
    throw new HttpError(409, "No puedes desactivar tu propio usuario");
  }
  const { rows } = await client.query(
    `UPDATE users SET activo = FALSE, updated_at = NOW()
     WHERE id = $1 AND tenant_id = $2 AND activo = TRUE
     RETURNING id`,
    [id, tenantId]
  );
  if (!rows[0]) throw new HttpError(404, "Usuario no encontrado");
  const { rows: user } = await client.query(
    `SELECT u.id, u.username AS usuario, u.activo, u.rol_id, r.nombre AS rol
     FROM users u LEFT JOIN roles r ON r.id = u.rol_id
     WHERE u.id = $1`,
    [id]
  );
  return user[0];
}

async function parseJson(request) {
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, "Los datos enviados no son válidos.");
  }
}

export async function handleUsers(request, env, client, tenantId, segments) {
  const method = request.method;
  const [first] = segments;

  if (method === "GET" && segments.length === 0) {
    await requirePermission(request, env, client, tenantId, "usuarios", "ver", { adminOnly: true });
    return Response.json({ users: await listUsers(client, tenantId) });
  }
  if (method === "POST" && segments.length === 0) {
    await requirePermission(request, env, client, tenantId, "usuarios", "crear", { adminOnly: true });
    const input = createSchema.parse(await parseJson(request));
    return Response.json({ user: await createUser(client, tenantId, input) });
  }
  if (method === "PUT" && first) {
    const { user: currentUser } = await requirePermission(request, env, client, tenantId, "usuarios", "editar", { adminOnly: true });
    const input = userSchema.parse(await parseJson(request));
    return Response.json({ user: await updateUser(client, tenantId, first, input, currentUser.id) });
  }
  if (method === "DELETE" && first) {
    const { user: currentUser } = await requirePermission(request, env, client, tenantId, "usuarios", "eliminar", { adminOnly: true });
    const user = await deactivateUser(client, tenantId, first, currentUser.id);
    return Response.json({ user, deactivated: true });
  }
  throw new HttpError(404, "Recurso no encontrado");
}
