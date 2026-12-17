import { getClient } from "../db/postgres-connection.js";

export async function withDb(request) {
  const client = await getClient();
  request.client = client;
  request.dbClient = client;

  try {
    await client.query("BEGIN");

    const tenantId = request.tenantId;
    if (tenantId) {
      await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    }
  } catch (err) {
    client.release();
    request.dbClient = null;
    throw err;
  }
}
