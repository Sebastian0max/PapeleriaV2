import { getStockReport, getProfitReport, getProfitEvolution } from "../services/reports-service.js";
import { cacheGet, cacheSet } from "../services/cache.js";

export async function reportsRoutes(app) {
  app.get("/stock", { config: { cacheOnRequest: { key: () => "reportes:stock" } }, preHandler: [app.requirePermission("reportes", "ver")] }, async (request) => {
    const cached = cacheGet(request.tenantId, "reportes:stock");
    if (cached) return cached;
    return cacheSet(request.tenantId, "reportes:stock", await getStockReport({ client: request.client, tenantId: request.tenantId }));
  });

  const periodoDe = (request) => ["dia", "semana", "mes"].includes(request.query.periodo) ? request.query.periodo : "mes";

  app.get("/ganancias", { config: { cacheOnRequest: { key: (r) => `reportes:ganancias:${periodoDe(r)}` } }, preHandler: [app.requirePermission("reportes", "ver")] }, async (request) => {
    const periodo = periodoDe(request);
    const key = `reportes:ganancias:${periodo}`;
    const cached = cacheGet(request.tenantId, key);
    if (cached) return cached;
    return cacheSet(request.tenantId, key, await getProfitReport(periodo, { client: request.client, tenantId: request.tenantId }));
  });

  app.get("/ganancias/evolucion", { config: { cacheOnRequest: { key: (r) => `reportes:ganancias:evolucion:${periodoDe(r)}` } }, preHandler: [app.requirePermission("reportes", "ver")] }, async (request) => {
    const periodo = periodoDe(request);
    const key = `reportes:ganancias:evolucion:${periodo}`;
    const cached = cacheGet(request.tenantId, key);
    if (cached) return cached;
    return cacheSet(request.tenantId, key, await getProfitEvolution(periodo, { client: request.client, tenantId: request.tenantId }));
  });
}
