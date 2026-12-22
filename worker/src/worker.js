import { errorResponse, notFound } from "./errors.js";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/api/health") {
        return Response.json({ ok: true, service: "papeleria-worker" });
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
