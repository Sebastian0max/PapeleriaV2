import { z } from "zod";
import { HttpError } from "./errors.js";
import { applyImportPreview, buildImportPreview, listImportLogs, parseImportFile, parseImportRowsJson, templateCsv } from "./import-service.js";
import { requirePermission } from "./permissions.js";

const confirmSchema = z.object({
  token: z.string().min(1)
});

const previewRowsSchema = z.object({
  filename: z.string().optional(),
  rows: z.array(z.record(z.unknown())).min(1)
});

async function parseJson(request) {
  try {
    return await request.json();
  } catch {
    throw new HttpError(400, "Los datos enviados no son válidos.");
  }
}

export async function handleImports(request, env, client, tenantId, segments) {
  const method = request.method;
  const [first] = segments;

  if (method === "GET" && first === "plantilla") {
    await requirePermission(request, env, client, tenantId, "importacion", "ver", { adminOnly: true });
    return new Response(templateCsv(), {
      headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": "attachment; filename=plantilla-productos.csv"
      }
    });
  }

  if (method === "POST" && first === "preview") {
    const { user } = await requirePermission(request, env, client, tenantId, "importacion", "crear", { adminOnly: true });
    const contentType = request.headers.get("content-type") || "";
    if (contentType.includes("application/json")) {
      const input = previewRowsSchema.parse(await parseJson(request));
      const parsed = parseImportRowsJson(input.rows, input.filename || "importacion.json");
      const preview = await buildImportPreview(client, tenantId, { ...parsed, adminId: user.id });
      return Response.json({ preview });
    }
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!file || typeof file.arrayBuffer !== "function") {
      throw new HttpError(400, "Archivo requerido");
    }
    if (!/\.(csv|tsv|txt)$/i.test(file.name || "")) {
      throw new HttpError(400, "El servidor solo admite CSV. Lee el Excel en el navegador y envía las filas en JSON.");
    }
    const parsed = await parseImportFile({
      filename: file.name || "importacion",
      toBuffer: async () => Buffer.from(await file.arrayBuffer())
    });
    const preview = await buildImportPreview(client, tenantId, { ...parsed, adminId: user.id });
    return Response.json({ preview });
  }

  if (method === "POST" && first === "confirmar") {
    const { user } = await requirePermission(request, env, client, tenantId, "importacion", "crear", { adminOnly: true });
    const { token } = confirmSchema.parse(await parseJson(request));
    const result = await applyImportPreview(client, tenantId, token, user.id);
    return Response.json({ result });
  }

  if (method === "GET" && first === "bitacora") {
    await requirePermission(request, env, client, tenantId, "importacion", "ver", { adminOnly: true });
    const query = Object.fromEntries(new URL(request.url).searchParams);
    return Response.json({ logs: await listImportLogs(client, tenantId, query) });
  }

  throw new HttpError(404, "Recurso no encontrado");
}
