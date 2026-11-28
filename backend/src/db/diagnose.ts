import '../config.ts';
import { createClient } from '@libsql/client';
import { readMigrationFiles } from 'drizzle-orm/migrator';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { databaseFailure } from './failures.ts';
import { checkDatabase } from './probe.ts';
import { remoteDatabaseSettings, tokenExpiryHint } from './settings.ts';

// Deliberately does not call openDb/migrate or fall back to a local file.
let client: ReturnType<typeof createClient> | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let stage = 'configuration';
let tokenExpiry = 'unknown';
try {
  const settings = remoteDatabaseSettings();
  tokenExpiry = tokenExpiryHint(settings.authToken);
  client = createClient(settings);
  const connection = client;
  await Promise.race([
    (async () => {
      stage = 'connectivity';
      await connection.execute('SELECT 1');
      stage = 'schema';
      await checkDatabase(connection);
      stage = 'migration_history';
      const expected = readMigrationFiles({
        migrationsFolder: resolve(dirname(fileURLToPath(import.meta.url)), '../../drizzle'),
      });
      const { rows } = await connection.execute(
        'SELECT hash, created_at FROM __drizzle_migrations',
      );
      const matches = expected.every((m) =>
        rows.some((r) => Number(r.created_at) === m.folderMillis && r.hash === m.hash),
      );
      if (!matches || rows.length !== expected.length) {
        console.log(
          JSON.stringify({ ok: false, stage, code: 'DB_MIGRATION_HISTORY_MISMATCH', tokenExpiry }),
        );
        process.exitCode = 1;
        return;
      }
      console.log(
        JSON.stringify({
          ok: true,
          stage: 'ready',
          tokenExpiry,
          migrations: rows.length,
          writeAccess: 'not_checked',
        }),
      );
    })(),
    new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(Object.assign(new Error('DB_TIMEOUT'), { code: 'DB_TIMEOUT' })),
        10_000,
      );
    }),
  ]);
} catch (error) {
  console.log(
    JSON.stringify({ ok: false, stage, code: databaseFailure(error) ?? 'INTERNAL', tokenExpiry }),
  );
  process.exitCode = 1;
} finally {
  clearTimeout(timer);
  client?.close();
}
