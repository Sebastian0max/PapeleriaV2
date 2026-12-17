import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeTestDb, resetTestDb } from "./helpers/postgres-test-db.js";
import { runMigrationIfNeeded } from "../db/postgres-migrate.js";

describe("postgres migration", () => {
  let pool;

  beforeAll(async () => {
    const state = await resetTestDb();
    pool = state.pool;
  }, 30000);

  afterAll(async () => {
    await closeTestDb();
  });

  it("creates the app schema needed by row level security", async () => {
    await pool.query("DROP SCHEMA IF EXISTS app CASCADE");
    await expect(runMigrationIfNeeded()).resolves.toBeUndefined();

    const { rows } = await pool.query(
      `SELECT 1 FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'app' AND p.proname = 'current_tenant_id'`
    );
    expect(rows).toHaveLength(1);
  });
});
