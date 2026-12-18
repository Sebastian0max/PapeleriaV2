import { afterAll, beforeAll, describe, expect, it } from "vitest";

describe("CORS origins from environment", () => {
  let app;

  beforeAll(async () => {
    process.env.CORS_ORIGINS = "https://app.example.com, http://127.0.0.1:5173";
    const { buildApp } = await import("../app.js");
    app = buildApp();
    await app.ready();
  }, 30000);

  afterAll(async () => {
    if (app) await app.close();
    delete process.env.CORS_ORIGINS;
  });

  it("allows configured origins and rejects others", async () => {
    const allowed = await app.inject({
      method: "OPTIONS",
      url: "/productos",
      headers: {
        origin: "https://app.example.com",
        "access-control-request-method": "GET"
      }
    });
    expect(allowed.headers["access-control-allow-origin"]).toBe("https://app.example.com");

    const denied = await app.inject({
      method: "OPTIONS",
      url: "/productos",
      headers: {
        origin: "https://evil.example.com",
        "access-control-request-method": "GET"
      }
    });
    expect(denied.headers["access-control-allow-origin"]).toBeUndefined();
  });
});
