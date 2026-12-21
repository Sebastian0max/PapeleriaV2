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

async function sale10(env) {
  const tenantId = env.SPIKE_TENANT_ID || "spike-tenant";
  const t0 = performance.now();
  let queries = 0;
  let waitMs = 0;
  const sql = postgres(connectionString(env), { max: 1, prepare: false });
  const q = async (fn) => {
    const start = performance.now();
    const result = await fn();
    waitMs += performance.now() - start;
    queries += 1;
    return result;
  };
  try {
    await q(() => sql`CREATE TABLE IF NOT EXISTS spike_products_10 (code text primary key, stock int not null)`);
    await q(() => sql`CREATE TABLE IF NOT EXISTS spike_sales_10 (id serial primary key, tenant text not null, total int not null)`);
    await q(() => sql`CREATE TABLE IF NOT EXISTS spike_details_10 (id serial primary key, sale_id int not null references spike_sales_10(id), code text not null, qty int not null, subtotal int not null)`);
    await q(() => sql`INSERT INTO spike_products_10 (code, stock) VALUES ${sql([...Array(10).keys()].map((i) => [`SPIKE10-${i + 1}`, 10]))} ON CONFLICT (code) DO NOTHING`);
    await q(() => sql`UPDATE spike_products_10 SET stock = 10 WHERE code LIKE 'SPIKE10-%'`);
    const setupQueries = queries;

    const saleId = await sql.begin(async (tx) => {
      const tq = (fn) => q(fn);
      await tq(() => tx`SELECT set_config('app.tenant_id', ${tenantId}, true)`);
      const products = await tq(() => tx`SELECT code, stock FROM spike_products_10 WHERE code LIKE 'SPIKE10-%' ORDER BY code FOR UPDATE`);
      if (products.length !== 10 || products.some((product) => product.stock < 1)) {
        throw new Error("spike stock insuficiente");
      }
      const inserted = await tq(() => tx`INSERT INTO spike_sales_10 (tenant, total) VALUES (${tenantId}, ${550}) RETURNING id`);
      const newSaleId = inserted[0].id;
      const codes = products.map((product) => product.code);
      const qtys = products.map(() => 1);
      const subtotals = products.map((_, index) => (index + 1) * 10);
      await tq(() => tx`UPDATE spike_products_10 p SET stock = p.stock - u.qty FROM unnest(${codes}::text[], ${qtys}::int[]) AS u(code, qty) WHERE p.code = u.code`);
      await tq(() => tx`INSERT INTO spike_details_10 (sale_id, code, qty, subtotal) SELECT ${newSaleId}, u.code, u.qty, u.subtotal FROM unnest(${codes}::text[], ${qtys}::int[], ${subtotals}::int[]) AS u(code, qty, subtotal)`);
      return newSaleId;
    });

    const totalMs = roundMs(t0);
    return {
      ok: true,
      saleId,
      items: 10,
      queries: { setup: setupQueries, transaction: queries - setupQueries, total: queries },
      steps: {
        wallMs: totalMs,
        waitApproxMs: Math.round(waitMs * 10) / 10,
        cpuApproxMs: Math.round(Math.max(0, totalMs - waitMs) * 10) / 10
      }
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
      if (url.pathname === "/api/sale-10") {
        return Response.json(await sale10(env));
      }
      return Response.json({ message: "Not Found" }, { status: 404 });
    } catch (err) {
      return Response.json({ ok: false, error: err.message }, { status: 500 });
    }
  }
};
