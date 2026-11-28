import type { Request, Response } from 'express';
import { createApp } from '../backend/src/app.ts';
import { deploymentAuth } from '../backend/src/auth.ts';
import { openDb } from '../backend/src/db/client.ts';
import { failureMessage, logFailure } from '../backend/src/db/failures.ts';
import { remoteDatabaseSettings } from '../backend/src/db/settings.ts';

let app: Promise<ReturnType<typeof createApp>> | undefined;
async function initialize() {
  const auth = deploymentAuth({ ...process.env, VERCEL: '1' });
  const { url, authToken } = remoteDatabaseSettings();
  const db = await openDb(url, authToken, false);
  try {
    return createApp(db, auth);
  } catch (error) {
    db.$client.close();
    throw error;
  }
}

export default async function handler(req: Request, res: Response) {
  try {
    app ??= initialize().catch((error) => {
      app = undefined;
      throw error;
    });
    (await app)(req, res);
  } catch (error) {
    const code = logFailure(error, 'initialize');
    // Before createApp runs this is Vercel's native response, not an Express response.
    res.setHeader('Cache-Control', 'no-store');
    res.status(503).json({ error: { code, message: failureMessage } });
  }
}
