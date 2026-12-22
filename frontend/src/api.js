function trimTrailingSlash(value) {
  return String(value || "").replace(/\/+$/, "");
}

const configuredBase = trimTrailingSlash(import.meta.env.VITE_API_URL || "");

export const API_BASE = configuredBase
  ? configuredBase.endsWith("/api") || import.meta.env.MODE === "desktop"
    ? configuredBase
    : `${configuredBase}/api`
  : "/api";

function normalizePath(p) {
  return "/" + String(p).replace(/^\/+/, "").replace(/\/+$/, "");
}

export function apiUrl(path) {
  const cleanPath = normalizePath(path);
  if (cleanPath === "/api" || cleanPath.startsWith("/api/")) return cleanPath;
  return `${API_BASE}${cleanPath}`;
}

export function friendlyErrorMessage(err, fallback) {
  const msg = err && err.message ? String(err.message) : "";
  if (!msg || msg === "Failed to fetch" || msg === "NetworkError when attempting to fetch resource." || msg.includes("NetworkError") || msg.includes("fetch")) {
    return "No se pudo conectar con el servidor. Revisa tu conexión e intenta de nuevo.";
  }
  if (/^Error del servidor \(5\d\d\)$/.test(msg) || msg === "Error de servidor") {
    return "Ocurrió un problema en el servidor. Intenta de nuevo en un momento.";
  }
  return msg || fallback;
}

export async function downloadExcel(token, path, filename, onError) {
  try {
    const res = await fetch(apiUrl(path), {
      headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) {
      const type = res.headers.get("content-type") || "";
      let msg = "";
      if (type.includes("application/json")) {
        const data = await res.json().catch(() => ({}));
        msg = data.message || "";
      } else {
        msg = (await res.text().catch(() => "")) || "";
      }
      if (!msg || res.status >= 500) {
        throw new Error(res.status >= 500 ? "Ocurrió un problema en el servidor. Intenta de nuevo en un momento." : "No se pudo completar la descarga.");
      }
      throw new Error(msg);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  } catch (err) {
    const msg = friendlyErrorMessage(err, "No se pudo completar la descarga.");
    if (onError) onError(msg);
  }
}

export function api(token, path, options = {}) {
  const isForm = options.body instanceof FormData;
  const hasJsonBody = options.body && !isForm;
  return fetch(apiUrl(path), {
    ...options,
    headers: {
      ...(hasJsonBody ? { "Content-Type": "application/json" } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(options.headers || {})
    }
  }).then(async (res) => {
    const type = res.headers.get("content-type") || "";
    const data = type.includes("application/json") ? await res.json().catch(() => ({})) : await res.text().catch(() => "");
    if (!res.ok) {
      const serverMsg = (data && data.message) || (typeof data === "string" ? data : "");
      if (res.status >= 500) {
        throw new Error(serverMsg && !/^Error/i.test(serverMsg) ? serverMsg : "Ocurrió un problema en el servidor. Intenta de nuevo en un momento.");
      }
      throw new Error(serverMsg || "No se pudo completar la acción.");
    }
    return data;
  }).catch((err) => {
    if (err instanceof TypeError || /Failed to fetch|NetworkError/i.test(String(err.message || ""))) {
      throw new Error("No se pudo conectar con el servidor. Revisa tu conexión e intenta de nuevo.");
    }
    throw err;
  });
}
