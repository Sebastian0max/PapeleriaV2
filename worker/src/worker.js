import { errorResponse, notFound } from "./errors.js";
import { withTenantTransaction } from "./db.js";
import { handleProducts } from "./products.js";
import { handleSales } from "./sales.js";
import { handleTransactions } from "./transactions.js";
import { handleReports } from "./reports.js";
import { handleUsers } from "./users.js";
import { handleRoles } from "./roles.js";
import { handleImports } from "./imports.js";
import { handleExports } from "./exports.js";
import { purgeExpiredRateLimits } from "./rate-limiter.js";
import { handleAuth } from "./auth-routes.js";

export default {
  async scheduled(event, env, ctx) {
    const work = (async () => {
      if (env.TENANT_ID) {
        await withTenantTransaction(env, new Request("http://worker.test/api/health"), async (client) => {
          await client.query("SELECT 1");
          await purgeExpiredRateLimits(client);
        });
      } else {
        const { default: postgres } = await import("postgres");
        const sql = postgres(env.HYPERDRIVE?.connectionString || env.DATABASE_URL, { max: 1, prepare: false });
        try {
          await sql`SELECT 1`;
        } finally {
          await sql.end({ timeout: 2 }).catch(() => {});
        }
      }
    })();
    if (ctx?.waitUntil) ctx.waitUntil(work);
    return work;
  },

  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/api/health") {
        return Response.json({ ok: true, service: "papeleria-worker" });
      }
      if (url.pathname === "/api/productos" || url.pathname.startsWith("/api/productos/")) {
        const segments = url.pathname.replace(/^\/api\/productos\/?/, "").split("/").filter(Boolean);
        return await withTenantTransaction(env, request, (client, tenantId) => handleProducts(request, env, client, tenantId, segments));
      }
      if (url.pathname === "/api/ventas" || url.pathname.startsWith("/api/ventas/")) {
        const segments = url.pathname.replace(/^\/api\/ventas\/?/, "").split("/").filter(Boolean);
        return await withTenantTransaction(env, request, (client, tenantId) => handleSales(request, env, client, tenantId, segments));
      }
      if (url.pathname === "/api/transacciones" || url.pathname.startsWith("/api/transacciones/")) {
        const segments = url.pathname.replace(/^\/api\/transacciones\/?/, "").split("/").filter(Boolean);
        return await withTenantTransaction(env, request, (client, tenantId) => handleTransactions(request, env, client, tenantId, segments));
      }
      if (url.pathname === "/api/reportes" || url.pathname.startsWith("/api/reportes/")) {
        const segments = url.pathname.replace(/^\/api\/reportes\/?/, "").split("/").filter(Boolean);
        return await withTenantTransaction(env, request, (client, tenantId) => handleReports(request, env, client, tenantId, segments));
      }
      if (url.pathname === "/api/usuarios" || url.pathname.startsWith("/api/usuarios/")) {
        const segments = url.pathname.replace(/^\/api\/usuarios\/?/, "").split("/").filter(Boolean);
        return await withTenantTransaction(env, request, (client, tenantId) => handleUsers(request, env, client, tenantId, segments));
      }
      if (url.pathname === "/api/roles" || url.pathname.startsWith("/api/roles/")) {
        const segments = url.pathname.replace(/^\/api\/roles\/?/, "").split("/").filter(Boolean);
        return await withTenantTransaction(env, request, (client, tenantId) => handleRoles(request, env, client, tenantId, segments));
      }
      if (url.pathname === "/api/importaciones" || url.pathname.startsWith("/api/importaciones/")) {
        const segments = url.pathname.replace(/^\/api\/importaciones\/?/, "").split("/").filter(Boolean);
        return await withTenantTransaction(env, request, (client, tenantId) => handleImports(request, env, client, tenantId, segments));
      }
      if (url.pathname === "/api/auth" || url.pathname.startsWith("/api/auth/")) {
        const segments = url.pathname.replace(/^\/api\/auth\/?/, "").split("/").filter(Boolean);
        return await withTenantTransaction(env, request, (client, tenantId) => handleAuth(request, env, client, tenantId, segments));
      }
      if (url.pathname === "/api/exportar" || url.pathname.startsWith("/api/exportar/")) {
        const segments = url.pathname.replace(/^\/api\/exportar\/?/, "").split("/").filter(Boolean);
        return await withTenantTransaction(env, request, (client, tenantId) => handleExports(request, env, client, tenantId, segments));
      }
      if (url.pathname.startsWith("/api/")) {
        throw notFound();
      }
      if (env.ASSETS) {
        return env.ASSETS.fetch(request);
      }
      return Response.json({ message: "Recurso no encontrado" }, { status: 404 });
    } catch (error) {
      return errorResponse(error);
    }
  }
};
