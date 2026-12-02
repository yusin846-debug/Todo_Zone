import express from 'express';
import { createHash, timingSafeEqual } from 'node:crypto';
import { agentRoutes } from './agent/routes.ts';
import type { AgentPlanner } from './agent/model.ts';
import type { Db } from './db/client.ts';
import { errorHandler } from './errors.ts';
import { apiRoutes } from './routes.ts';
import { authHandlers, type AuthConfig } from './auth.ts';
import { planSyncReady, readPlanOverrides, savePlanOverrides, initializePlanSync } from './services/plan-sync.ts';

// 서버 설정만 담당한다. 포트에 붙이는 일은 index.ts가 한다 (테스트에서 app만 쓰기 위해).
export function createApp(db: Db, auth?: AuthConfig, planner?: AgentPlanner) {
  const app = express();
  app.use(express.json());
  if (auth) {
    const handlers = authHandlers(db, auth);
    app.get('/api/auth/session', handlers.session);
    app.post('/api/auth/login', handlers.login);
    app.post('/api/auth/logout', handlers.logout);
    // Read-only capability: no session, board, agent or mutation access.
    app.post('/api/plan/share', async (req, res) => {
      res.set('Cache-Control', 'private, no-store');
      res.set('Referrer-Policy', 'no-referrer');
      const token = req.body?.token;
      const hash = process.env.WEDDING_PLAN_SHARE_HASH ?? '';
      if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token) ||
          !/^[a-f0-9]{64}$/.test(hash) ||
          !timingSafeEqual(createHash('sha256').update(token).digest(), Buffer.from(hash, 'hex'))) {
        return res.status(403).json({ error: { code: 'FORBIDDEN', message: '유효하지 않은 공유 링크예요.' } });
      }
      try { 
        const plan = readPlan(true);
        const syncReady = await planSyncReady(db);
        const overrides = syncReady ? await readPlanOverrides(db, plan) : {};
        return res.json({ plan, syncReady, overrides });
      }
      catch { return res.status(500).json({ error: { code: 'INTERNAL', message: '계획을 불러오지 못했어요.' } }); }
    });
    app.use('/api', handlers.guard);
  } else {
    app.get('/api/auth/session', (_req, res) =>
      res.set('Cache-Control', 'no-store').json({ required: false, authenticated: true }),
    );
  }
  app.get('/api/plan', async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const plan = auth ? readPlan(false) : null;
      const syncReady = !!auth && await planSyncReady(db);
      const overrides = syncReady ? await readPlanOverrides(db, plan) : {};
      return res.json({ plan, syncReady, overrides });
    }
    catch { return res.status(500).json({ error: { code: 'INTERNAL', message: '계획을 불러오지 못했어요.' } }); }
  });
  // Explicit, owner-authorized initialization only. Normal reads never run DDL.
  app.post('/api/plan/sync', async (req, res) => {
    if (!auth) return res.sendStatus(403);
    const plan = readPlan(false);
    if (!plan) return res.sendStatus(404);
    await initializePlanSync(db);
    await savePlanOverrides(db, plan, req.body?.overrides, true);
    return res.json({ plan, syncReady: true, overrides: await readPlanOverrides(db, plan) });
  });
  app.patch('/api/plan/status', async (req, res) => {
    if (!auth) return res.sendStatus(403);
    const plan = readPlan(false);
    if (!plan) return res.sendStatus(404);
    if (!(await planSyncReady(db))) return res.status(409).json({error:{code:'VALIDATION',message:'먼저 계획 동기화를 시작해 주세요.'}});
    await savePlanOverrides(db, plan, req.body?.overrides, false);
    return res.json({ plan, syncReady: true, overrides: await readPlanOverrides(db, plan) });
  });
  app.use('/api/agent', agentRoutes(db, planner));
  app.use('/api', apiRoutes(db));
  app.use(errorHandler);
  return app;
}

// Plan values stay on the server. Shared viewers receive only the planning data.
function readPlan(shared: boolean) {
  const raw = process.env.WEDDING_PLAN_JSON;
  if (!raw) return null;
  const plan = JSON.parse(raw);
  const completed = JSON.parse(process.env.WEDDING_PLAN_COMPLETED_JSON ?? '[]');
  const gifts = JSON.parse(process.env.WEDDING_PLAN_GIFTS_JSON ?? '{"fixed":[],"conditional":[]}');
  const people = JSON.parse(process.env.WEDDING_PLAN_PEOPLE_JSON ?? '{"bySlot":{},"incomplete":[],"nonPeople":[]}');
  const additions = JSON.parse(process.env.WEDDING_PLAN_ADDITIONS_JSON ?? '{}') as Record<string, string[]>;
  for (const [label, names] of Object.entries(additions)) {
    if (!Array.isArray(names) || !names.every(name => typeof name === 'string')) continue;
    people.bySlot[label] = [...new Set([...(people.bySlot[label] ?? []), ...names])];
  }
  // Additional private slots are merged without replacing existing schedule data or status keys.
  const extraSlots = JSON.parse(process.env.WEDDING_PLAN_EXTRA_SLOTS_JSON ?? '[]') as { date: string; region: string; slot: [string, string, string]; people: string[] }[];
  for (const extra of extraSlots) {
    if (!extra || !/^\d{4}-\d{2}-\d{2}$/.test(extra.date) || !Array.isArray(extra.slot) || extra.slot.length !== 3 || !extra.slot.every(value => typeof value === 'string') || !Array.isArray(extra.people) || !extra.people.every(name => typeof name === 'string')) continue;
    if (!plan.days.some((day: [string, string, [string, string, string][]]) => day[2].some(slot => slot[1] === extra.slot[1]))) {
      const day = plan.days.find((entry: [string, string, [string, string, string][]]) => entry[0] === extra.date);
      if (day) { day[1] = extra.region; day[2].push(extra.slot); }
      else plan.days.push([extra.date, extra.region, [extra.slot]]);
    }
    people.bySlot[extra.slot[1]] = extra.people;
  }
  plan.days.sort((a: [string], b: [string]) => a[0].localeCompare(b[0]));
  if (shared) return { title: plan.title, subtitle: plan.subtitle, days: plan.days, sheetUrl: '', notes: [], completed, gifts, people, additions };
  return { ...plan, completed, gifts, people, additions };
}
