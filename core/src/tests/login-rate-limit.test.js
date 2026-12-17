import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestDb, resetTestDb } from "./helpers/postgres-test-db.js";
import { resetRateLimit } from "../services/rate-limiter.js";

describe("login rate limit", () => {
  let app;

  beforeAll(async () => {
    await resetTestDb();
    const { buildApp } = await import("../app.js");
    app = buildApp();
    await app.ready();
  }, 30000);

  afterAll(async () => {
    resetRateLimit("login:127.0.0.1");
    if (app) await app.close();
    await closeTestDb();
  });

  it("blocks repeated failed logins instead of resetting the counter", async () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const response = await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { usuario: "vendedor", password: "incorrecta" }
      });
      expect(response.statusCode, `attempt ${attempt + 1}`).toBe(401);
    }

    const blocked = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { usuario: "vendedor", password: "incorrecta" }
    });
    expect(blocked.statusCode).toBe(429);
  });

  it("resets the counter after a successful login", async () => {
    resetRateLimit("login:127.0.0.1");
    for (let attempt = 0; attempt < 4; attempt++) {
      await app.inject({
        method: "POST",
        url: "/auth/login",
        payload: { usuario: "vendedor", password: "incorrecta" }
      });
    }
    const success = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { usuario: "vendedor", password: "clave123" }
    });
    expect(success.statusCode).toBe(200);

    const next = await app.inject({
      method: "POST",
      url: "/auth/login",
      payload: { usuario: "vendedor", password: "incorrecta" }
    });
    expect(next.statusCode).toBe(401);
  });
});
