export function normalizePermissionKey(key) {
  return String(key ?? "").replace(":", "_");
}

export function permissionKey(modulo, accion) {
  return `${modulo}_${accion}`;
}

export function hasPermission(user, key) {
  if (!user) return false;
  if (user.rol === "admin") return true;
  const permissions = user.permisos || [];
  return permissions.includes(normalizePermissionKey(key)) || permissions.includes(key);
}

export function permissionParts(item) {
  if (item?.modulo && item?.accion) return [item.modulo, item.accion];
  const code = String(item?.codigo || "");
  const separator = code.indexOf("_");
  if (separator > 0) return [code.slice(0, separator), code.slice(separator + 1)];
  return [code, ""];
}
