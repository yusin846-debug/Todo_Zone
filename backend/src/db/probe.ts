import type { Client } from '@libsql/client';
import { getTableColumns, getTableName } from 'drizzle-orm';
import * as schema from './schema.ts';

/** Read-only readiness check. LIMIT 0 validates table/column names without returning user rows. */
export async function checkDatabase(
  client: Pick<Client, 'execute'>,
  tables = Object.values(schema),
) {
  await client.execute('SELECT 1');
  for (const table of tables) {
    const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
    const columns = Object.values(getTableColumns(table)).map((column) => quote(column.name));
    await client.execute(`SELECT ${columns.join(', ')} FROM ${quote(getTableName(table))} LIMIT 0`);
  }
}
