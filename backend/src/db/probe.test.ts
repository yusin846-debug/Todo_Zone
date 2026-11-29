import { afterEach, expect, it, vi } from 'vitest';
import request from 'supertest';
import { createApp } from '../app.ts';
import { openDb, type Db } from './client.ts';
import { checkDatabase } from './probe.ts';

const databases: Db[] = [];
afterEach(() => {
  databases.splice(0).forEach((db) => db.$client.close());
  vi.restoreAllMocks();
});
async function setup(migrate = true) {
  const db = await openDb(':memory:', undefined, migrate);
  databases.push(db);
  return db;
}
it('readiness checks only use SELECT and do not read Card data', async () => {
  const db = await setup();
  const spy = vi.spyOn(db.$client, 'execute');
  await checkDatabase(db.$client);
  expect(spy.mock.calls.length).toBeGreaterThan(1);
  for (const [statement] of spy.mock.calls) {
    expect(statement).toMatch(/^SELECT /);
    expect(statement === 'SELECT 1' || String(statement).endsWith(' LIMIT 0')).toBe(true);
  }
});
it('missing schema yields a distinct 503, not a false healthy response or implicit migration', async () => {
  const db = await setup(false);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const api = request(createApp(db));
  const result = await api.get('/api/health').expect(503);
  expect(result.body.error.code).toBe('DB_SCHEMA_MISMATCH');
  expect(result.headers['cache-control']).toBe('no-store');
  const agent = await api.get('/api/agent/status').expect(503);
  expect(agent.body.error.code).toBe('DB_SCHEMA_MISMATCH');
  expect(
    (await db.$client.execute("SELECT name FROM sqlite_master WHERE type = 'table'")).rows,
  ).toEqual([]);
});
it('schema mismatch in a Drizzle Board query is classified without leaking query parameters', async () => {
  const db = await setup();
  await db.$client.execute('ALTER TABLE cards DROP COLUMN checklist');
  const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
  const result = await request(createApp(db)).get('/api/board').expect(503);
  expect(result.body.error.code).toBe('DB_SCHEMA_MISMATCH');
  expect(JSON.stringify(spy.mock.calls)).not.toContain('SELECT');
});
it('a warm connection failure is detected and a subsequent read can recover', async () => {
  const db = await setup();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const api = request(createApp(db));
  await api.get('/api/health').expect(200, { status: 'ok' });
  vi.spyOn(db.$client, 'execute').mockRejectedValueOnce(
    Object.assign(new Error('private'), { code: 'ECONNRESET' }),
  );
  expect((await api.get('/api/health').expect(503)).body.error.code).toBe('DB_UNAVAILABLE');
  await api.get('/api/health').expect(200);
});
it('readiness and Agent status remain behind owner authentication', async () => {
  const db = await setup(false);
  const api = request(
    createApp(db, {
      passwordHash: `scrypt:${'a'.repeat(32)}:${'b'.repeat(128)}`,
      sessionSecret: 's'.repeat(32),
      secure: true,
    }),
  );
  await api.get('/api/health').expect(401);
  await api.get('/api/agent/status').expect(401);
});
