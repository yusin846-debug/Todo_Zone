import { afterEach, describe, expect, it, vi } from 'vitest';
import { LibsqlError } from '@libsql/client';
import { databaseFailure, logFailure } from './failures.ts';
import { remoteDatabaseSettings, tokenExpiryHint } from './settings.ts';

afterEach(() => vi.restoreAllMocks());
describe('DB diagnostics', () => {
  it.each([
    [{}, 'DB_CONFIG_MISSING'],
    [{ DATABASE_URL: 'libsql://db.example', DATABASE_AUTH_TOKEN: '  ' }, 'DB_CONFIG_MISSING'],
    [{ DATABASE_URL: 'file:local.db', DATABASE_AUTH_TOKEN: 'token' }, 'DB_CONFIG_INVALID'],
    [
      { DATABASE_URL: 'libsql://db.example?authToken=secret', DATABASE_AUTH_TOKEN: 'token' },
      'DB_CONFIG_INVALID',
    ],
    [{ DATABASE_URL: 'libsql://db.example', DATABASE_AUTH_TOKEN: 'token\n' }, 'DB_CONFIG_INVALID'],
  ])('rejects missing/unsafe remote configuration without local fallback', (env, code) => {
    expect(() => remoteDatabaseSettings(env)).toThrow(code);
  });
  it('accepts a Turso URL and reports unverified token expiry without exposing the JWT', () => {
    expect(
      remoteDatabaseSettings({ DATABASE_URL: 'libsql://db.example', DATABASE_AUTH_TOKEN: 'token' }),
    ).toEqual({ url: 'libsql://db.example', authToken: 'token' });
    const token = (exp: number) =>
      `header.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.signature`;
    expect(tokenExpiryHint(token(10), 11_000)).toBe('expired');
    expect(tokenExpiryHint(token(12), 11_000)).toBe('not_expired');
    expect(tokenExpiryHint('opaque-token')).toBe('unknown');
  });
  it.each([
    [new LibsqlError('no such table: cards', 'SQLITE_ERROR'), 'DB_SCHEMA_MISMATCH'],
    [new LibsqlError('no such column: checklist', 'SQLITE_ERROR'), 'DB_SCHEMA_MISMATCH'],
    [
      new LibsqlError('table cards has no column named checklist', 'SQLITE_ERROR'),
      'DB_SCHEMA_MISMATCH',
    ],
    [new LibsqlError('readonly', 'SQLITE_READONLY'), 'DB_PERMISSION_DENIED'],
    [new LibsqlError('expired', 'TOKEN_EXPIRED'), 'DB_AUTH_EXPIRED'],
    [Object.assign(new Error('request failed'), { status: 401 }), 'DB_AUTH_FAILED'],
    [Object.assign(new Error('request failed'), { status: 403 }), 'DB_AUTH_FAILED'],
    [Object.assign(new Error('request failed'), { status: 503 }), 'DB_UNAVAILABLE'],
    [Object.assign(new Error('DNS failed'), { code: 'ENOTFOUND' }), 'DB_UNAVAILABLE'],
    [new LibsqlError('locked', 'SQLITE_BUSY'), 'DB_UNAVAILABLE'],
    [new LibsqlError('constraint', 'SQLITE_CONSTRAINT'), undefined],
    [new Error('SQL parameters contain no such table: private user text'), undefined],
  ])('classifies nested failures conservatively', (cause, expected) => {
    expect(databaseFailure(new Error('Drizzle SQL + private parameters', { cause }))).toBe(
      expected,
    );
  });
  it('handles cyclic causes and never prints secrets or SQL in logs', () => {
    const error = Object.assign(new Error('token=private; SELECT private FROM cards'), {
      code: 'ENOTFOUND',
    });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(logFailure(error, 'initialize')).toBe('DB_UNAVAILABLE');
    expect(spy).toHaveBeenCalledWith(
      JSON.stringify({ event: 'server_failure', phase: 'initialize', code: 'DB_UNAVAILABLE' }),
    );
    const cyclic = { cause: undefined as unknown };
    cyclic.cause = cyclic;
    expect(databaseFailure(cyclic)).toBeUndefined();
  });
});
