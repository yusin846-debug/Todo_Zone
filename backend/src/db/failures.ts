import type { ApiErrorCode } from '@todo-zone/shared';

export type FailureCode = Extract<ApiErrorCode, `DB_${string}` | 'AUTH_CONFIG_INVALID'>;
export class ConfigurationError extends Error {
  constructor(readonly code: FailureCode) {
    super(code);
  }
}

/** Inspect nested libSQL/Drizzle causes, but never log messages, SQL, parameters or tokens. */
export function databaseFailure(error: unknown): FailureCode | undefined {
  const seen = new Set<unknown>();
  for (let current = error; current && typeof current === 'object' && !seen.has(current);) {
    seen.add(current);
    if (current instanceof ConfigurationError) return current.code;
    const e = current as { code?: string; message?: string; status?: number; cause?: unknown };
    const code = typeof e.code === 'string' ? e.code : '';
    const message = typeof e.message === 'string' ? e.message : '';
    // SQLite messages are inspected only on driver errors, not on outer SQL/parameter strings.
    if (code.startsWith('SQLITE_') && /no such (?:table|column)|has no column named/i.test(message))
      return 'DB_SCHEMA_MISMATCH';
    if (code.startsWith('SQLITE_READONLY')) return 'DB_PERMISSION_DENIED';
    if (['AUTH_EXPIRED', 'TOKEN_EXPIRED', 'JWT_EXPIRED'].includes(code)) return 'DB_AUTH_EXPIRED';
    if (
      ['SQLITE_AUTH', 'UNAUTHORIZED', 'AUTH_FAILED', 'FORBIDDEN'].includes(code) ||
      e.status === 401 ||
      e.status === 403
    )
      return 'DB_AUTH_FAILED';
    if (['URL_INVALID', 'URL_SCHEME_NOT_SUPPORTED', 'URL_PARAM_NOT_SUPPORTED'].includes(code))
      return 'DB_CONFIG_INVALID';
    if (
      [
        'ECONNRESET',
        'ECONNREFUSED',
        'ENOTFOUND',
        'EAI_AGAIN',
        'ETIMEDOUT',
        'UND_ERR_CONNECT_TIMEOUT',
        'UND_ERR_HEADERS_TIMEOUT',
        'HRANA_WEBSOCKET_ERROR',
        'HRANA_CLOSED_ERROR',
        'SQLITE_BUSY',
        'SQLITE_LOCKED',
        'DB_TIMEOUT',
      ].includes(code) ||
      (typeof e.status === 'number' && (e.status >= 500 || e.status === 429))
    )
      return 'DB_UNAVAILABLE';
    // HTTP 401/403 may be exposed in the cause; don't classify SERVER_ERROR before inspecting it.
    current = e.cause;
  }
  return undefined;
}

export function logFailure(
  error: unknown,
  phase: 'initialize' | 'request' | 'diagnose' | 'migrate',
) {
  const code = databaseFailure(error) ?? 'INTERNAL';
  console.error(JSON.stringify({ event: 'server_failure', phase, code }));
  return code;
}

export const failureMessage =
  '서버의 DB 연결 또는 설정을 확인해 주세요. 잠시 후 다시 시도해 주세요.';
