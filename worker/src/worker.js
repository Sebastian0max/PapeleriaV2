import { errorResponse, notFound } from "./errors.js";
import { withTenantTransaction } from "./db.js";
import { handleProducts } from "./products.js";

export default {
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
