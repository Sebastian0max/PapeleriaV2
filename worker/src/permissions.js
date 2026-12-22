import { bearerToken, verifyToken } from "./auth.js";
import { HttpError } from "./errors.js";

export async function getUserWithPermissions(client, tenantId, userId) {
  const { rows } = await client.query(
    `SELECT u.*, r.nombre AS rol
     FROM users u
     JOIN roles r ON r.id = u.rol_id
     WHERE u.id = $1 AND u.tenant_id = $2`,
    [userId, tenantId]
  );
  if (!rows[0]) return null;
  const user = rows[0];
  const { rows: perms } = await client.query(
    `SELECT p.codigo FROM permisos p
     JOIN rol_permisos rp ON rp.permiso_id = p.id
     WHERE rp.rol_id = $1 AND rp.tenant_id = $2`,
    [user.rol_id, tenantId]
  );
  return {
    ...user,
    id: user.id,
    usuario: user.username,
    permisos: perms.map((perm) => perm.codigo)
  };
}

export async function hasPermission(client, tenantId, userId, modulo, accion) {
  const { rows } = await client.query(
    `SELECT 1 FROM rol_permisos rp
     JOIN permisos p ON p.id = rp.permiso_id
     JOIN users u ON u.rol_id = rp.rol_id
     WHERE u.id = $1 AND u.tenant_id = $2 AND rp.tenant_id = $2
       AND p.codigo = $3`,
    [userId, tenantId, `${modulo}_${accion}`]
  );
  return rows.length > 0;
}

export async function requirePermission(request, env, client, tenantId, modulo, accion, { adminOnly = false } = {}) {
  const payload = await verifyToken(bearerToken(request), env.JWT_SECRET);
  const user = await getUserWithPermissions(client, tenantId, payload.id);
  if (!user) throw new HttpError(403, "No tienes permiso para realizar esta accion");
  if (adminOnly && user.rol !== "admin") {
    throw new HttpError(403, "Esta funcion solo esta disponible para admin");
  }
  if (!(await hasPermission(client, tenantId, user.id, modulo, accion))) {
    throw new HttpError(403, adminOnly ? "Esta funcion solo esta disponible para admin" : "No tienes permiso para realizar esta accion");
  }
  return { payload, user };
}
