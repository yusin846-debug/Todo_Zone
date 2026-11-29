import { ConfigurationError } from './failures.ts';

/** Deployment/remote CLI operations must never silently fall back to an empty local DB. */
export function remoteDatabaseSettings(env = process.env) {
  const url = env.DATABASE_URL;
  const authToken = env.DATABASE_AUTH_TOKEN;
  if (!url?.trim() || !authToken?.trim()) throw new ConfigurationError('DB_CONFIG_MISSING');
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ConfigurationError('DB_CONFIG_INVALID');
  }
  if (
    url !== url.trim() ||
    authToken !== authToken.trim() ||
    parsed.protocol !== 'libsql:' ||
    !parsed.hostname ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    (parsed.pathname && parsed.pathname !== '/')
  )
    throw new ConfigurationError('DB_CONFIG_INVALID');
  return { url, authToken };
}

/** Unverified JWT metadata is a hint only; a live query is authoritative. No token is returned. */
export function tokenExpiryHint(token: string, now = Date.now()) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return 'unknown' as const;
    const payload = JSON.parse(Buffer.from(parts[1]!, 'base64url').toString('utf8'));
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) return 'unknown' as const;
    return payload.exp * 1000 <= now ? ('expired' as const) : ('not_expired' as const);
  } catch {
    return 'unknown' as const;
  }
}
