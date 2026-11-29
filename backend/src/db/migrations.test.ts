import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, copyFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { expect, it } from 'vitest';
import { openDb } from './client.ts';
import { checkDatabase } from './probe.ts';

it('upgrades existing Cards from 0001 and reapplies migrations without losing data or duplicating seeds', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'todo-zone-migration-'));
  const source = resolve(dirname(fileURLToPath(import.meta.url)), '../../drizzle');
  const historical = join(directory, 'historical');
  mkdirSync(join(historical, 'meta'), { recursive: true });
  const journal = JSON.parse(readFileSync(join(source, 'meta/_journal.json'), 'utf8'));
  journal.entries = journal.entries.slice(0, 2);
  writeFileSync(join(historical, 'meta/_journal.json'), JSON.stringify(journal));
  for (const entry of journal.entries)
    copyFileSync(join(source, `${entry.tag}.sql`), join(historical, `${entry.tag}.sql`));
  const url = `file:${join(directory, 'test.db')}`;
  let client = createClient({ url });
  try {
    await migrate(drizzle(client), { migrationsFolder: historical });
    const inbox = '00000000-0000-4000-8000-000000000001';
    const now = '2026-10-07T00:00:00.000Z';
    await client.execute({
      sql: 'INSERT INTO projects (id, name, name_key, color, icon, is_inbox, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)',
      args: ['project-test', '보존 Project', '보존 project', 'sage', 'folder', now, now],
    });
    for (const [id, status, project] of [
      ['todo-card', 'todo', inbox],
      ['done-card', 'done', 'project-test'],
    ]) {
      await client.execute({
        sql: 'INSERT INTO cards (id, title, memo, due_date, status, position, project_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)',
        args: [id!, '보존 Card', '기존 메모', '2026-12-01', status!, project!, now, now],
      });
    }
    const before = (await client.execute('SELECT * FROM cards ORDER BY id')).rows;
    client.close();
    client = (await openDb(url)).$client;
    await checkDatabase(client);
    const upgraded = (await client.execute('SELECT * FROM cards ORDER BY id')).rows;
    expect(upgraded).toHaveLength(2);
    upgraded.forEach((row, i) => {
      expect(row).toMatchObject(before[i]!);
      expect(row.checklist).toBe('[]');
      expect(row.completed_at).toBe(row.status === 'done' ? now : null);
    });
    expect((await client.execute('PRAGMA foreign_key_check')).rows).toEqual([]);
    const history = (await client.execute('SELECT * FROM __drizzle_migrations')).rows;
    client.close();
    client = (await openDb(url)).$client;
    expect((await client.execute('SELECT * FROM cards ORDER BY id')).rows).toEqual(upgraded);
    expect((await client.execute('SELECT * FROM __drizzle_migrations')).rows).toEqual(history);
    expect((await client.execute('SELECT count(*) AS n FROM projects')).rows[0]!.n).toBe(2);
    expect((await client.execute('SELECT count(*) AS n FROM areas')).rows[0]!.n).toBe(4);
  } finally {
    client.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
