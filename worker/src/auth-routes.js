import { z } from "zod";
import { signToken, verifyPassword, verifyToken } from "./auth.js";
import { HttpError, ConfigurationError } from "./errors.js";
import { checkRateLimit, resetRateLimit } from "./rate-limiter.js";
import { listUserPermissions } from "./permissions-list.js";

const loginSchema = z.object({
  usuario: z.string().min(1),
  password: z.string().min(1)
});

async function findUserByUsername(client, tenantId, username) {
  const { rows } = await client.query(
    `SELECT u.*, r.nombre AS rol_nombre
     FROM users u
     LEFT JOIN roles r ON r.id = u.rol_id
     WHERE u.username = $1 AND u.tenant_id = $2 AND u.activo = TRUE`,
    [username, tenantId]
  );
  const row = rows[0];
  if (!row) return null;
  return {
    id: row.id,
    usuario: row.username,
    password_hash: row.password_hash,
    rol: row.rol_nombre || null,
    rol_id: row.rol_id,
    activo: row.activo ? 1 : 0,
    creado_en: row.created_at
  };
}

async function getUserSessionById(client, tenantId, id) {
  const { rows } = await client.query(
    `SELECT u.*, r.nombre AS rol
     FROM users u
     JOIN roles r ON r.id = u.rol_id
     WHERE u.id = $1 AND u.tenant_id = $2 AND u.activo = TRUE`,
    [id, tenantId]
  );
  const user = rows[0];
  if (!user) return null;
  return {
    id: user.id,
    usuario: user.username,
    rol: user.rol,
    rol_id: user.rol_id,
    permisos: await listUserPermissions(client, tenantId, user.id)
  };
}

async function parseJson(request) {
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, "Los datos enviados no son válidos.");
  }
}

export async function handleAuth(request, env, client, tenantId, segments) {
  const [first] = segments;

  if (request.method === "POST" && first === "login") {
    const input = loginSchema.parse(await parseJson(request));
    const ip = request.headers.get("cf-connecting-ip") || request.headers.get("x-forwarded-for") || "unknown";
    const rlIp = await checkRateLimit(client, `login:${tenantId}:${ip}:${input.usuario}`, 5);
    if (!rlIp.allowed) {
      return Response.json({ message: `Demasiados intentos. Espera ${rlIp.retryAfter}s.` }, { status: 429 });
    }
    const rlUser = await checkRateLimit(client, `login-user:${tenantId}:${input.usuario}`, 10);
    if (!rlUser.allowed) {
      return Response.json({ message: `Demasiados intentos. Espera ${rlUser.retryAfter}s.` }, { status: 429 });
    }
    const user = await findUserByUsername(client, tenantId, input.usuario);
    if (!user) {
      return Response.json({ message: "Usuario o password incorrectos" }, { status: 401 });
    }
    if (!(await verifyPassword(input.password, user.password_hash))) {
      return Response.json({ message: "Usuario o password incorrectos" }, { status: 401 });
    }
    const sessionUser = await getUserSessionById(client, tenantId, user.id);
    await resetRateLimit(client, `login:${tenantId}:${ip}:${input.usuario}`);
    await resetRateLimit(client, `login-user:${tenantId}:${input.usuario}`);
    try {
      const token = await signToken({ id: user.id, usuario: user.usuario, rol: sessionUser.rol, tenant_id: tenantId }, env.JWT_SECRET, 12 * 3600);
      return Response.json({ token, user: sessionUser });
    } catch (error) {
      if (error instanceof ConfigurationError) throw error;
      throw error;
    }
  }

  if (request.method === "GET" && first === "me") {
    const authorization = request.headers.get("authorization") || "";
    const token = authorization.replace(/^Bearer\s+/i, "");
    if (!token) throw new HttpError(401, "No autorizado");
    const payload = await verifyToken(token, env.JWT_SECRET);
    const user = await getUserSessionById(client, tenantId, payload.id);
    if (!user) throw new HttpError(401, "No autorizado");
    return Response.json({ user });
  }

  throw new HttpError(404, "Recurso no encontrado");
}
