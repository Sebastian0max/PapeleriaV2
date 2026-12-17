const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function normalizeRoleId(value) {
  const text = String(value ?? "");
  if (UUID_PATTERN.test(text)) return text;
  return Number(text);
}
