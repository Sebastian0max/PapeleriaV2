import postgres from "postgres";

function connectionString(env) {
  return env.HYPERDRIVE?.connectionString || env.DATABASE_URL;
}

function adapter(executor) {
  return {
    async query(text, params = []) {
      const rows = await executor.unsafe(text, params);
      return { rows: [...rows], rowCount: rows.count ?? rows.length };
    }
  };
}

export async function resolveTenantId(sql, hostname) {
  const host = String(hostname || "localhost");
  if (host.startsWith("localhost") || host.startsWith("127.0.0.1") || host === "0.0.0.0") {
    const rows = await sql`SELECT id FROM tenants ORDER BY created_at ASC LIMIT 1`;
    return rows[0]?.id || null;
  }
  const subdomain = host.split(".")[0];
  const rows = await sql`SELECT id FROM tenants WHERE subdomain = ${subdomain}`;
  if (rows[0]) return rows[0].id;
  const fallback = await sql`SELECT id FROM tenants ORDER BY created_at ASC LIMIT 1`;
  return fallback[0]?.id || null;
}

export async function withTenantTransaction(env, request, handler) {
  const sql = postgres(connectionString(env), { max: 1, prepare: false });
  try {
    const tenantId = await resolveTenantId(sql, new URL(request.url).hostname);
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
