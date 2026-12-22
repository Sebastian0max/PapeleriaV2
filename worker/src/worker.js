import { errorResponse, HttpError } from "./errors.js";

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname === "/api/health") {
        return Response.json({ ok: true, service: "papeleria-worker" });
      }
      if (url.pathname.startsWith("/api/")) {
        throw new HttpError(404, "Not Found");
      }
      if (env.ASSETS) {
        return env.ASSETS.fetch(request);
      }
      return Response.json({ message: "Not Found" }, { status: 404 });
    } catch (error) {
      return errorResponse(error);
    }
  }
};
