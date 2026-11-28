import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it.each(['diagnose.ts', 'migrate.ts'])(
  '%s rejects missing remote credentials without creating a local DB',
  (script) => {
    const directory = mkdtempSync(join(tmpdir(), 'todo-zone-command-'));
    const here = dirname(fileURLToPath(import.meta.url));
    const env = { ...process.env };
    delete env.DATABASE_URL;
    delete env.DATABASE_AUTH_TOKEN;
    try {
      const result = spawnSync(
        process.execPath,
        [
          '--import',
          resolve(here, '../../../node_modules/tsx/dist/loader.mjs'),
          resolve(here, script),
          '--remote',
        ],
        { cwd: directory, env, encoding: 'utf8', timeout: 15_000 },
      );
      expect(result.status, result.stderr).toBe(1);
      expect(result.stdout + result.stderr).toContain('DB_CONFIG_MISSING');
      expect(readdirSync(directory)).toEqual([]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
