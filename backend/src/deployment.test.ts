import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';

const mocks = vi.hoisted(() => ({ openDb: vi.fn(), createApp: vi.fn() }));
vi.mock('./db/client.ts', () => ({ openDb: mocks.openDb }));
vi.mock('./app.ts', () => ({ createApp: mocks.createApp }));
beforeEach(() => {
  vi.resetModules();
  vi.resetAllMocks();
  vi.stubEnv('AUTH_PASSWORD_HASH', `scrypt:${'a'.repeat(32)}:${'b'.repeat(128)}`);
  vi.stubEnv('AUTH_SESSION_SECRET', 's'.repeat(32));
  vi.stubEnv('DATABASE_URL', 'libsql://test.example');
  vi.stubEnv('DATABASE_AUTH_TOKEN', 'test-token');
  vi.spyOn(console, 'error').mockImplementation(() => {});
  mocks.openDb.mockResolvedValue({ $client: { close: vi.fn() } });
  mocks.createApp.mockReturnValue((_req: express.Request, res: express.Response) =>
    res.json({ ready: true }),
  );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});
async function api() {
  const { default: handler } = await import('../../api/index.ts');
  const app = express();
  app.use(handler);
  return request(app);
}
describe('Vercel initialization', () => {
  it('reports missing DB configuration without ever opening a local DB', async () => {
    vi.stubEnv('DATABASE_URL', '');
    const result = await (await api()).get('/api/auth/session').expect(503);
    expect(result.body.error.code).toBe('DB_CONFIG_MISSING');
    expect(result.headers['cache-control']).toBe('no-store');
    expect(mocks.openDb).not.toHaveBeenCalled();
  });
  it('distinguishes application auth configuration from Turso authentication', async () => {
    vi.stubEnv('AUTH_PASSWORD_HASH', 'invalid');
    expect((await (await api()).get('/api/auth/session').expect(503)).body.error.code).toBe(
      'AUTH_CONFIG_INVALID',
    );
    expect(mocks.openDb).not.toHaveBeenCalled();
  });
  it('shares concurrent initialization, does not migrate, and retries after a transient failure', async () => {
    const { default: handler } = await import('../../api/index.ts');
    const response = () => {
      const res = { setHeader: vi.fn(), status: vi.fn(), json: vi.fn() };
      res.status.mockReturnValue(res);
      return res;
    };
    const first = response();
    const second = response();
    const req = {} as express.Request;
    let reject!: (e: unknown) => void;
    mocks.openDb.mockReturnValueOnce(
      new Promise((_resolve, rejectPromise) => {
        reject = rejectPromise;
      }),
    );
    const requests = Promise.all([
      handler(req, first as unknown as express.Response),
      handler(req, second as unknown as express.Response),
    ]);
    expect(mocks.openDb).toHaveBeenCalledTimes(1);
    reject(Object.assign(new Error('private database/token'), { code: 'ENOTFOUND' }));
    await requests;
    for (const res of [first, second]) {
      expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'no-store');
      expect(res.status).toHaveBeenCalledWith(503);
      expect(res.json).toHaveBeenCalledWith({
        error: { code: 'DB_UNAVAILABLE', message: expect.any(String) },
      });
    }
    const recovered = response();
    await handler(req, recovered as unknown as express.Response);
    await handler(req, recovered as unknown as express.Response);
    expect(recovered.json).toHaveBeenCalledWith({ ready: true });
    expect(mocks.openDb).toHaveBeenCalledTimes(2);
    expect(mocks.openDb).toHaveBeenLastCalledWith('libsql://test.example', 'test-token', false);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain('private');
  });
  it('classifies wrapped HTTP authentication failures as DB auth, not app login failure', async () => {
    mocks.openDb.mockRejectedValue(new Error('outer', { cause: { status: 401 } }));
    expect((await (await api()).get('/api/auth/session').expect(503)).body.error.code).toBe(
      'DB_AUTH_FAILED',
    );
  });
});
