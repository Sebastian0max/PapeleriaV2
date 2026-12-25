export async function listUserPermissions(client, tenantId, userId) {
  const { rows } = await client.query(
    `SELECT p.codigo AS permiso
     FROM rol_permisos rp
     JOIN permisos p ON p.id = rp.permiso_id
     JOIN users u ON u.rol_id = rp.rol_id
     WHERE u.id = $1 AND u.tenant_id = $2 AND rp.tenant_id = $2`,
    [userId, tenantId]
  );
  return rows.map((row) => row.permiso);
}
