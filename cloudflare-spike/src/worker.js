import postgres from "postgres";
import bcrypt from "bcryptjs";

function roundMs(start, end = performance.now()) {
  return Math.round((end - start) * 10) / 10;
}

function connectionString(env) {
  return env.HYPERDRIVE?.connectionString || env.DATABASE_URL;
}

async function pingDb(env) {
  const tenantId = env.SPIKE_TENANT_ID || "spike-tenant";
  const t0 = performance.now();
  const sql = postgres(connectionString(env), { max: 1, prepare: false });
  try {
    const tConnectStart = performance.now();
    await sql`SELECT 1 AS ping`;
    const connectMs = roundMs(tConnectStart);

    const tTxStart = performance.now();
    const txResult = await sql.begin(async (tx) => {
      await tx`SELECT set_config('app.tenant_id', ${tenantId}, true)`;
      const setting = await tx`SELECT current_setting('app.tenant_id', true) AS v`;
      const ping = await tx`SELECT 1 AS ping`;
      return { setting: setting[0].v, ping: ping[0].ping };
    });
    const transactionMs = roundMs(tTxStart);

    const password = env.SPIKE_TEST_PASSWORD || "clave123";
    let bcryptHashMs = null;
    let bcryptOk;
    const tHashStart = performance.now();
    if (env.SPIKE_TEST_HASH) {
      bcryptOk = await bcrypt.compare(password, env.SPIKE_TEST_HASH);
    } else {
      const hash = await bcrypt.hash(password, 10);
      bcryptHashMs = roundMs(tHashStart);
      const tCompareStart = performance.now();
      bcryptOk = await bcrypt.compare(password, hash);
      return {
        ok: true,
        ping: txResult.ping,
        tenantSetting: txResult.setting,
        bcryptOk,
        steps: {
          connectMs,
          transactionMs,
          bcryptHashMs,
          bcryptCompareMs: roundMs(tCompareStart),
          totalMs: roundMs(t0)
        }
      };
    }
    const tCompareStart = tHashStart;
    return {
      ok: true,
      ping: txResult.ping,
      tenantSetting: txResult.setting,
      bcryptOk,
      steps: {
        connectMs,
        transactionMs,
        bcryptHashMs,
        bcryptCompareMs: roundMs(tCompareStart),
        totalMs: roundMs(t0)
      }
    };
  } finally {
    await sql.end({ timeout: 2 }).catch(() => {});
  }
}

async function tenantIsolation(env) {
  const firstTenant = env.SPIKE_TENANT_ID || "tenant-a-spike";
  const secondTenant = "tenant-b-spike";
  const sql = postgres(connectionString(env), { max: 1, prepare: false });
  try {
    const firstSetting = await sql.begin(async (tx) => {
      await tx`SELECT set_config('app.tenant_id', ${firstTenant}, true)`;
      const rows = await tx`SELECT current_setting('app.tenant_id', true) AS v`;
      return rows[0].v;
    });
    const second = await sql.begin(async (tx) => {
      const beforeRows = await tx`SELECT current_setting('app.tenant_id', true) AS v`;
      await tx`SELECT set_config('app.tenant_id', ${secondTenant}, true)`;
      const afterRows = await tx`SELECT current_setting('app.tenant_id', true) AS v`;
      return { before: beforeRows[0].v, after: afterRows[0].v };
    });
    const pass = firstSetting === firstTenant && second.before === "" && second.after === secondTenant;
    return {
      ok: pass,
      firstTenantSetting: firstSetting,
      leakedTenantSettingBeforeSecondSet: second.before,
      secondTenantSetting: second.after,
      pass
    };
  } finally {
    await sql.end({ timeout: 2 }).catch(() => {});
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/api/health") {
        return Response.json({ ok: true, service: "papeleria-api-spike" });
      }
      if (url.pathname === "/api/ping-db") {
        return Response.json(await pingDb(env));
      }
      if (url.pathname === "/api/tenant-isolation") {
        return Response.json(await tenantIsolation(env));
      }
      return Response.json({ message: "Not Found" }, { status: 404 });
    } catch (err) {
      return Response.json({ ok: false, error: err.message }, { status: 500 });
    }
  }
};
