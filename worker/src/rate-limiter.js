async function sha256Hex(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function checkRateLimit(client, key, maxAttempts = 5) {
  const WINDOW_MS = 15 * 60 * 1000;
  const MAX_ATTEMPTS = maxAttempts;
  const keyHash = await sha256Hex(key);
  const now = Date.now();
  const { rows } = await client.query(
    "SELECT window_start, count FROM login_rate_limits WHERE key_hash = $1 FOR UPDATE",
    [keyHash]
  );
  const entry = rows[0];
  if (!entry || Number(now - new Date(entry.window_start).getTime()) > WINDOW_MS) {
    await client.query(
      `INSERT INTO login_rate_limits (key_hash, window_start, count) VALUES ($1, NOW(), 1)
       ON CONFLICT (key_hash) DO UPDATE SET window_start = EXCLUDED.window_start, count = 1`,
      [keyHash]
    );
    return { allowed: true, remaining: MAX_ATTEMPTS - 1 };
  }
  const count = Number(entry.count) + 1;
  await client.query(
    "UPDATE login_rate_limits SET count = $1 WHERE key_hash = $2",
    [count, keyHash]
  );
  if (count > MAX_ATTEMPTS) {
    const retryAfter = Math.ceil((WINDOW_MS - (now - new Date(entry.window_start).getTime())) / 1000);
    return { allowed: false, remaining: 0, retryAfter };
  }
  return { allowed: true, remaining: MAX_ATTEMPTS - count };
}

export async function resetRateLimit(client, key) {
  const keyHash = await sha256Hex(key);
  await client.query("DELETE FROM login_rate_limits WHERE key_hash = $1", [keyHash]);
}

export async function purgeExpiredRateLimits(client) {
  const { rowCount } = await client.query(
    "DELETE FROM login_rate_limits WHERE window_start <= NOW() - INTERVAL '15 minutes'"
  );
  return rowCount;
}
