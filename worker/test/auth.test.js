import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { hashPassword, verifyPassword, signToken, verifyToken } from "../src/auth.js";

describe("worker auth helpers", () => {
  it("hashes and verifies passwords behind the isolated functions", async () => {
    const hash = await hashPassword("clave123", 10);
    assert.equal(await verifyPassword("clave123", hash), true);
    assert.equal(await verifyPassword("incorrecta", hash), false);
    assert.equal(await verifyPassword("clave123", ""), false);
  });

  it("signs and verifies HS256 tokens", async () => {
    const token = await signToken({ id: "user-1", rol: "admin" }, "test-secret");
    const payload = await verifyToken(token, "test-secret");
    assert.equal(payload.id, "user-1");
    assert.equal(payload.rol, "admin");
    await assert.rejects(() => verifyToken(token, "otro-secret"));
  });
});
