import { config } from '../config.ts';
import { openDb } from './client.ts';
import { remoteDatabaseSettings } from './settings.ts';
import { logFailure } from './failures.ts';

try {
  const settings =
    process.argv.includes('--remote') || process.env.VERCEL === '1'
      ? remoteDatabaseSettings()
      : { url: config.databaseUrl, authToken: process.env.DATABASE_AUTH_TOKEN };
  const db = await openDb(settings.url, settings.authToken);
  db.$client.close();
  console.log('DB migrations applied.');
} catch (error) {
  logFailure(error, 'migrate');
  process.exitCode = 1;
}
