import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { callWorker, DATABASE_URL, JWT_SECRET, resetWorkerDb, tokenFor } from "./helpers/db.js";
import { invalidateCache } from "../../core/src/services/cache.js";

function normalizeUserBody(body) {
  const clone = structuredClone(body);
  const strip = (user) => {
    if (!user) return;
    delete user.id;
    delete user.rol_id;
    delete user.creado_en;
    if (typeof user.usuario === "string") user.usuario = user.usuario.replace(/_w($|_)/, "$1");
  };
  if (Array.isArray(clone.users)) clone.users.forEach(strip);
  strip(clone.user);
  return clone;
}

function normalizeRoleBody(body) {
  const clone = structuredClone(body);
  const strip = (role) => {
    if (!role) return;
    delete role.id;
    delete role.tenant_id;
    delete role.created_at;
    delete role.updated_at;
    delete role.user_count;
  };
  if (Array.isArray(clone.roles)) clone.roles.forEach(strip);
  strip(clone.role);
  if (Array.isArray(clone.permissions)) {
    clone.permissions = clone.permissions.map((permiso) => {
      const copy = { ...permiso };
      delete copy.id;
      return copy;
    });
  }
  return clone;
}

describe("paridad usuarios y roles Fastify vs Worker", () => {
  let state;
  let fastify;
  let adminToken;
  let fastifyRoleId;
  let workerRoleId;
  let fastifyUserId;
  let workerUserId;

  before(async () => {
    process.env.SUPABASE_DATABASE_URL = DATABASE_URL;
    process.env.DATABASE_URL = DATABASE_URL;
    process.env.PG_SSL = "0";
    process.env.JWT_SECRET = JWT_SECRET;
    state = await resetWorkerDb();

    const { buildApp } = await import("../../core/src/app.js");
    fastify = buildApp();
    await fastify.ready();
    const login = await fastify.inject({
      method: "POST",
      url: "/auth/login",
      payload: { usuario: "admin", password: "clave123" }
    });
    assert.equal(login.statusCode, 200);
    adminToken = login.json().token;
  }, { timeout: 30000 });

  after(async () => {
    if (fastify) await fastify.close();
    const { closePool } = await import("../../core/src/db/postgres-connection.js");
    await closePool().catch(() => {});
    await state.sql.end({ timeout: 2 }).catch(() => {});
  });

  it("lista usuarios y roles con el mismo JSON", async () => {
    const fastifyUsers = await fastify.inject({
      method: "GET",
      url: "/usuarios",
      headers: { authorization: `Bearer ${adminToken}` }
    });
    const workerUsers = await callWorker(state, "/usuarios", { role: "admin" });
    assert.equal(workerUsers.status, fastifyUsers.statusCode);
    assert.deepEqual(normalizeUserBody(workerUsers.body), normalizeUserBody(fastifyUsers.json()));

    const fastifyRoles = await fastify.inject({
      method: "GET",
      url: "/roles",
      headers: { authorization: `Bearer ${adminToken}` }
    });
    const workerRoles = await callWorker(state, "/roles", { role: "admin" });
    assert.equal(workerRoles.status, fastifyRoles.statusCode);
    assert.deepEqual(normalizeRoleBody(workerRoles.body), normalizeRoleBody(fastifyRoles.json()));
  });

  it("crea y edita roles con el mismo JSON normalizado", async () => {
    await state.sql`DELETE FROM roles WHERE tenant_id = ${state.tenantId} AND nombre IN ('Editor', 'Editor senior')`;
    const payload = { nombre: "Editor", permisos: ["productos_ver", "ventas:crear"] };
    const fastifyCreate = await fastify.inject({
      method: "POST",
      url: "/roles",
      headers: { authorization: `Bearer ${adminToken}` },
      payload
    });
    await state.sql`UPDATE roles SET nombre = 'Editor worker' WHERE tenant_id = ${state.tenantId} AND nombre = 'Editor'`;
    const workerCreate = await callWorker(state, "/roles", { method: "POST", role: "admin", body: payload });
    assert.equal(workerCreate.status, fastifyCreate.statusCode);
    assert.deepEqual(normalizeRoleBody(workerCreate.body), normalizeRoleBody(fastifyCreate.json()));
    fastifyRoleId = fastifyCreate.json().role.id;
    workerRoleId = workerCreate.body.role.id;

    const updatePayload = { nombre: "Editor senior", permisos: ["productos_ver"] };
    const fastifyUpdate = await fastify.inject({
      method: "PUT",
      url: `/roles/${fastifyRoleId}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: updatePayload
    });
    assert.equal(fastifyUpdate.statusCode, 200);
    await state.sql`DELETE FROM roles WHERE tenant_id = ${state.tenantId} AND nombre = 'Editor senior' AND id != ${workerRoleId}`;
    await state.sql`UPDATE roles SET nombre = 'Editor worker senior' WHERE id = ${workerRoleId}`;
    const workerUpdate = await callWorker(state, `/roles/${workerRoleId}`, {
      method: "PUT",
      role: "admin",
      body: updatePayload
    });
    assert.equal(workerUpdate.status, fastifyUpdate.statusCode);
    assert.equal(workerUpdate.body.role.nombre, "Editor senior");
  });

  it("crea, edita y desactiva usuarios con el mismo JSON normalizado", async () => {
    const fastifyAdmin = await fastify.inject({
      method: "GET",
      url: "/usuarios",
      headers: { authorization: `Bearer ${adminToken}` }
    });
    const fastifySellerRole = fastifyAdmin.json().users.find((user) => user.rol === "vendedor").rol_id;

    await state.sql.begin(async (tx) => {
      await tx`SELECT set_config('app.tenant_id', ${state.tenantId}, true)`;
      await tx`DELETE FROM users WHERE tenant_id = ${state.tenantId} AND username LIKE 'nuevo_paridad%'`;
    });
    const createPayload = { usuario: "nuevo_paridad", password: "clave123", rol_id: fastifySellerRole, activo: true };
    const fastifyCreate = await fastify.inject({
      method: "POST",
      url: "/usuarios",
      headers: { authorization: `Bearer ${adminToken}` },
      payload: createPayload
    });
    assert.equal(fastifyCreate.statusCode, 200, JSON.stringify(fastifyCreate.json()));

    const workerCreate = await callWorker(state, "/usuarios", {
      method: "POST",
      role: "admin",
      body: { usuario: "nuevo_paridad_w", password: "clave123", rol_id: fastifySellerRole, activo: true }
    });
    assert.equal(workerCreate.status, fastifyCreate.statusCode);
    assert.deepEqual(normalizeUserBody(workerCreate.body), normalizeUserBody(fastifyCreate.json()));
    fastifyUserId = fastifyCreate.json().user.id;
    workerUserId = workerCreate.body.user.id;

    const updatePayload = { usuario: "nuevo_paridad_editado", rol_id: fastifySellerRole, activo: true };
    const workerUpdatePayload = { usuario: "nuevo_paridad_w_editado", rol_id: fastifySellerRole, activo: true };
    const fastifyUpdate = await fastify.inject({
      method: "PUT",
      url: `/usuarios/${fastifyUserId}`,
      headers: { authorization: `Bearer ${adminToken}` },
      payload: updatePayload
    });
    const foundAfterCreate = await state.sql`SELECT id, username FROM users WHERE id = ${fastifyUserId}`;
    assert.equal(fastifyUpdate.statusCode, 200, `found=${JSON.stringify(foundAfterCreate)} body=${JSON.stringify(fastifyUpdate.json())}`);
    await state.sql.begin(async (tx) => {
      await tx`SELECT set_config('app.tenant_id', ${state.tenantId}, true)`;
      await tx`UPDATE users SET username = 'nuevo_paridad_w' WHERE id = ${workerUserId}`;
    });
    const workerUpdate = await callWorker(state, `/usuarios/${workerUserId}`, {
      method: "PUT",
      role: "admin",
      body: workerUpdatePayload
    });
    assert.equal(workerUpdate.status, fastifyUpdate.statusCode);
    assert.equal(workerUpdate.body.user.usuario, "nuevo_paridad_w_editado");

    const fastifyDelete = await fastify.inject({
      method: "DELETE",
      url: `/usuarios/${fastifyUserId}`,
      headers: { authorization: `Bearer ${adminToken}` }
    });
    const workerDelete = await callWorker(state, `/usuarios/${workerUserId}`, { method: "DELETE", role: "admin" });
    assert.equal(workerDelete.status, fastifyDelete.statusCode);
    assert.deepEqual(normalizeUserBody(workerDelete.body), normalizeUserBody(fastifyDelete.json()));
  });
});
