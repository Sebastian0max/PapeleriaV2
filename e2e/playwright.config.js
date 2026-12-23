import { defineConfig } from "@playwright/test";

const backendEnv = {
  SUPABASE_DATABASE_URL: "postgres://postgres:papdev@127.0.0.1:55432/papeleria_dev",
  DATABASE_URL: "postgres://postgres:papdev@127.0.0.1:55432/papeleria_dev",
  PG_SSL: "0",
  JWT_SECRET: "test-secret-de-al-menos-32-caracteres-123456",
  PORT: "4000"
};

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.spec.js",
  timeout: 60000,
  workers: 1,
  reporter: "line",
  globalSetup: "./seed.mjs",
  use: {
    baseURL: "http://127.0.0.1:5173",
    viewport: { width: 1200, height: 900 }
  },
  webServer: [
    {
      command: "node ../core/src/index.js",
      url: "http://127.0.0.1:4000/health",
      reuseExistingServer: true,
      env: backendEnv,
      timeout: 60000
    },
    {
      command: "npm --prefix ../frontend run dev -- --port 5173 --host 127.0.0.1",
      url: "http://127.0.0.1:5173",
      reuseExistingServer: true,
      timeout: 60000
    }
  ]
});
