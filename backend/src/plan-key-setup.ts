import { createHash, randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';

// A separately scoped credential. Never print or commit the raw API key.
const key = randomBytes(32).toString('base64url');
const hash = createHash('sha256').update(key).digest('hex');
writeFileSync('.env.plan-integration', `WEDDING_PLAN_API_KEY=${key}\nWEDDING_PLAN_API_KEY_HASH=${hash}\n`, {flag:'wx',mode:0o600});
console.log('Created backend/.env.plan-integration. Register only the hash in Production. Keep the key in your approved credential store.');
