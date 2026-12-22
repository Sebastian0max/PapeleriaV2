import bcrypt from "bcryptjs";
import { ConfigurationError, HttpError } from "./errors.js";

function requireJwtSecret(secret) {
  if (!secret || String(secret).length < 32) {
    throw new ConfigurationError("JWT_SECRET falta o tiene menos de 32 caracteres");
  }
  return String(secret);
}

export async function hashPassword(password, rounds = 10) {
  return bcrypt.hash(password, rounds);
}

export async function verifyPassword(password, hash) {
  if (!hash) return false;
  try {
    return await bcrypt.compare(password, hash);
  } catch {
    return false;
  }
}

function base64UrlEncode(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(text) {
  const base64 = text.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function hmacKey(secret) {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(requireJwtSecret(secret)),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export async function signToken(payload, secret, ttlSeconds = 7 * 24 * 60 * 60) {
  const header = base64UrlEncode(new TextEncoder().encode(JSON.stringify({ alg: "HS256", typ: "JWT" })));
  const now = Math.floor(Date.now() / 1000);
  const body = base64UrlEncode(new TextEncoder().encode(JSON.stringify({ ...payload, iat: now, exp: now + ttlSeconds })));
  const unsigned = `${header}.${body}`;
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret), new TextEncoder().encode(unsigned));
  return `${unsigned}.${base64UrlEncode(new Uint8Array(signature))}`;
}

export async function verifyToken(token, secret) {
  const parts = String(token || "").split(".");
  if (parts.length !== 3) throw new HttpError(401, "No autorizado");
  const [header, body, signature] = parts;
  const valid = await crypto.subtle.verify(
    "HMAC",
    await hmacKey(secret),
    base64UrlDecode(signature),
    new TextEncoder().encode(`${header}.${body}`)
  );
  if (!valid) throw new HttpError(401, "No autorizado");
  let payload;
  try {
    payload = JSON.parse(new TextDecoder().decode(base64UrlDecode(body)));
  } catch {
    throw new HttpError(401, "No autorizado");
  }
  if (payload.exp && Math.floor(Date.now() / 1000) > payload.exp) {
    throw new HttpError(401, "No autorizado");
  }
  return payload;
}

export function bearerToken(request) {
  const authorization = request.headers.get("authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : "";
}
