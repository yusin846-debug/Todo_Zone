import express from 'express';
import { agentRoutes } from './agent/routes.ts';
import type { AgentPlanner } from './agent/model.ts';
import type { Db } from './db/client.ts';
import { errorHandler } from './errors.ts';
import { apiRoutes } from './routes.ts';
import { authHandlers, type AuthConfig } from './auth.ts';

// 서버 설정만 담당한다. 포트에 붙이는 일은 index.ts가 한다 (테스트에서 app만 쓰기 위해).
export function createApp(db: Db, auth?: AuthConfig, planner?: AgentPlanner) {
  const app = express();
  app.use(express.json());
  if (auth) {
    const handlers = authHandlers(db, auth);
    app.get('/api/auth/session', handlers.session);
    app.post('/api/auth/login', handlers.login);
    app.post('/api/auth/logout', handlers.logout);
    app.use('/api', handlers.guard);
  } else {
    app.get('/api/auth/session', (_req, res) =>
      res.set('Cache-Control', 'no-store').json({ required: false, authenticated: true }),
    );
  }
  // Plans contain private owner data. Never bundle them into the public frontend.
  app.get('/api/plan', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    const raw = auth ? process.env.WEDDING_PLAN_JSON : undefined;
    if (!raw) return res.json({ plan: null });
    try {
      const plan = JSON.parse(raw);
      const completed = JSON.parse(process.env.WEDDING_PLAN_COMPLETED_JSON ?? '[]');
      const gifts = JSON.parse(process.env.WEDDING_PLAN_GIFTS_JSON ?? '{"fixed":[],"conditional":[]}');
      const people = JSON.parse(process.env.WEDDING_PLAN_PEOPLE_JSON ?? '{"bySlot":{},"incomplete":[],"nonPeople":[]}');
      return res.json({ plan: { ...plan, completed, gifts, people } });
    } catch {
      return res.status(500).json({ error: { code: 'INTERNAL', message: '계획을 불러오지 못했어요.' } });
    }
  });
  app.use('/api/agent', agentRoutes(db, planner));
  app.use('/api', apiRoutes(db));
  app.use(errorHandler);
  return app;
}
