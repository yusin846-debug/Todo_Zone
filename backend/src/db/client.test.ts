import { expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ execute: vi.fn(), close: vi.fn() }));
vi.mock('@libsql/client', () => ({ createClient: () => mocks }));
import { openDb } from './client.ts';
it('closes the failed client before propagating initialization errors', async () => {
  const error = Object.assign(new Error('unavailable'), { code: 'ECONNRESET' });
  mocks.execute.mockRejectedValue(error);
  await expect(openDb('libsql://test.example', 'test-token', false)).rejects.toBe(error);
  expect(mocks.close).toHaveBeenCalledOnce();
});
