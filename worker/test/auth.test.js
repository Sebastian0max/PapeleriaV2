import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { hashPassword, verifyPassword, signToken, verifyToken } from "../src/auth.js";
import { ConfigurationError, errorResponse } from "../src/errors.js";

const SECRET = "test-secret-de-al-menos-32-caracteres-123456";

describe("worker auth helpers", () => {
  it("hashes and verifies passwords behind the isolated functions", async () => {
    const hash = await hashPassword("clave123", 10);
    assert.equal(await verifyPassword("clave123", hash), true);
    assert.equal(await verifyPassword("incorrecta", hash), false);
    assert.equal(await verifyPassword("clave123", ""), false);
  });

  it("signs and verifies HS256 tokens", async () => {
    const token = await signToken({ id: "user-1", rol: "admin" }, SECRET);
    const payload = await verifyToken(token, SECRET);
    assert.equal(payload.id, "user-1");
    assert.equal(payload.rol, "admin");
    await assert.rejects(() => verifyToken(token, "otro-secret-de-al-menos-32-caracteres-123456"));
  });

  it("rejects missing or short JWT secrets as configuration errors", async () => {
    await assert.rejects(() => signToken({ id: "user-1" }, ""), ConfigurationError);
    await assert.rejects(() => signToken({ id: "user-1" }, "corto"), ConfigurationError);
    await assert.rejects(() => verifyToken("a.b.c", undefined), ConfigurationError);

    const response = errorResponse(new ConfigurationError("JWT_SECRET falta o tiene menos de 32 caracteres"));
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { message: "Ocurrió un problema en el servidor. Intenta de nuevo en un momento." });
  });
});
