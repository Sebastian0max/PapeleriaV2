import postgres from "postgres";
import { HttpError } from "./errors.js";

function connectionString(env) {
  return env.HYPERDRIVE?.connectionString || env.DATABASE_URL;
}

function adapter(executor) {
  return {
    async query(text, params = []) {
      const rows = await executor.unsafe(text, params.map((param) => (param === undefined ? null : param)));
      return { rows: [...rows], rowCount: rows.count ?? rows.length };
    }
  };
}

export async function resolveTenantId(sql, hostname, env = {}) {
  if (env.TENANT_ID) return env.TENANT_ID;
  const host = String(hostname || "localhost");
  if (host.startsWith("localhost") || host.startsWith("127.0.0.1") || host === "0.0.0.0") {
    const rows = await sql`SELECT id FROM tenants ORDER BY created_at ASC LIMIT 1`;
    if (!rows[0]) throw new HttpError(404, "Empresa no encontrada");
    return rows[0].id;
  }
  const subdomain = host.split(".")[0];
  const rows = await sql`SELECT id FROM tenants WHERE subdomain = ${subdomain}`;
  if (!rows[0]) throw new HttpError(404, "Empresa no encontrada");
  return rows[0].id;
}

export async function withTenantTransaction(env, request, handler) {
  const sql = postgres(connectionString(env), { max: 1, prepare: false });
  try {
    const tenantId = await resolveTenantId(sql, new URL(request.url).hostname, env);
    return await sql.begin(async (tx) => {
      if (tenantId) {
        await tx`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
      }
      return handler(adapter(tx), tenantId);
    });
  } finally {
    await sql.end({ timeout: 2 }).catch(() => {});
  }
}
