import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import request from 'supertest';
import { createApp } from './app.ts';
import { hashPassword } from './auth.ts';
import { openDb } from './db/client.ts';

const key = 'A'.repeat(43); // synthetic test credential
const other = 'B'.repeat(43);
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const apiPath = '/api/plan/integration/meetings';
beforeEach(() => {
  vi.stubEnv('WEDDING_PLAN_API_KEY_HASH',digest(key));
  vi.stubEnv('WEDDING_PLAN_SHARE_HASH',digest(other));
  vi.stubEnv('WEDDING_PLAN_JSON',JSON.stringify({title:'Test Plan',days:[['2026-12-19','North',[['12:00','Existing','가안'],['14:00','Preparation','확정']]],['2026-12-25','South',[['13:00','Other','확정']]]],notes:['private'],sheetUrl:'private'}));
  vi.stubEnv('WEDDING_PLAN_PEOPLE_JSON',JSON.stringify({bySlot:{Existing:['Existing']},incomplete:[],nonPeople:['Preparation']}));
  vi.stubEnv('WEDDING_PLAN_GIFTS_JSON',JSON.stringify({fixed:[{name:'Gift'}],conditional:[]}));
  vi.stubEnv('WEDDING_PLAN_COMPLETED_JSON',JSON.stringify([['','Completed','완료']]));
  for (const name of ['WEDDING_PLAN_ADDITIONS_JSON','WEDDING_PLAN_EXTRA_SLOTS_JSON','WEDDING_PLAN_MOVES_JSON']) vi.stubEnv(name,'');
  vi.stubEnv('WEDDING_PLAN_ADDITIONS_JSON','{}');
  vi.stubEnv('WEDDING_PLAN_EXTRA_SLOTS_JSON','[]');
  vi.stubEnv('WEDDING_PLAN_MOVES_JSON','[]');
});
afterEach(() => vi.unstubAllEnvs());
async function setup() {
  const db = await openDb(':memory:');
  const auth = {passwordHash:await hashPassword('synthetic-test-password'),sessionSecret:'S'.repeat(32),secure:false};
  return {db,auth,api:request(createApp(db,auth))};
}
describe('scoped wedding meeting integration', () => {
  it('denies absent, incorrect, or share credentials and cannot access other APIs', async () => {
    const {db,api} = await setup();
    try {
      await api.get(apiPath).expect(401);
      await api.get(apiPath).set('Authorization',`Bearer ${other}`).expect(401);
      await api.put(apiPath).send({label:'Unauthorized'}).expect(401);
      await api.get('/api/board').set('Authorization',`Bearer ${key}`).expect(401);
      await api.get('/api/plan').set('Authorization',`Bearer ${key}`).expect(401);
      await api.delete(apiPath).set('Authorization',`Bearer ${key}`).expect(404);
      expect((await db.$client.execute("SELECT name FROM sqlite_master WHERE name='wedding_plan_meetings'")).rows).toHaveLength(0);
      vi.stubEnv('WEDDING_PLAN_API_KEY_HASH','');
      await api.get(apiPath).set('Authorization',`Bearer ${key}`).expect(503);
    } finally {db.$client.close();}
  });
  it('validates inputs, adds once, moves and completes without changing unrelated meetings; persists across app creation', async () => {
    const {db,auth,api} = await setup();
    const put = (data:object) => api.put(apiPath).set('Authorization',`Bearer ${key}`).send(data);
    try {
      const initial = await api.get(apiPath).set('Authorization',`Bearer ${key}`).expect(200);
      expect(initial.body.meetings.map((item:{label:string}) => item.label)).toEqual(['Existing','Other']);
      expect(initial.body).not.toHaveProperty('notes');
      await put({label:'Invalid',date:'2026-02-30',time:'미정',status:'확정'}).expect(400);
      await put({label:'Gift',date:'2026-12-20',time:'미정',status:'확정'}).expect(400);
      await put({label:'Completed',date:'2026-12-20',time:'미정',status:'확정'}).expect(400);
      await put({label:'Preparation',status:'완료'}).expect(400);
      const add = {label:'New group',date:'2027-01-15',time:'미정',status:'확정',people:['Member']};
      expect((await put(add).expect(201)).body.meeting).toMatchObject(add);
      expect((await put(add).expect(200)).body.meeting).toMatchObject(add);
      await put({label:'Existing',date:'2026-12-25',time:'18:00',status:'확정'}).expect(200);
      await put({label:'Existing',status:'완료',people:['Existing','Additional']}).expect(200);
      const fresh = request(createApp(db,auth));
      const list = (await fresh.get(apiPath).set('Authorization',`Bearer ${key}`).expect(200)).body.meetings;
      expect(list.filter((item:{label:string})=>item.label==='New group')).toHaveLength(1);
      expect(list.find((item:{label:string})=>item.label==='Existing')).toMatchObject({date:'2026-12-25',region:'South',time:'18:00',status:'완료',people:['Existing','Additional']});
      expect(list.find((item:{label:string})=>item.label==='Other')).toMatchObject({date:'2026-12-25',time:'13:00',status:'확정'});
      const share = (await fresh.post('/api/plan/share').send({token:other}).expect(200)).body;
      expect(share.plan.days.flatMap((day:[string,string,unknown[]])=>day[2])).toContainEqual(['미정','New group','확정']);
      expect(share.plan.sheetUrl).toBe('');
      expect(share.plan.additions.Existing).toEqual(['Additional']);
      expect(Object.values(share.overrides)).toContainEqual({base:'가안',status:'완료'});
      // The read-only capability cannot mutate a plan.
      await fresh.put(apiPath).send({token:other,label:'Other',status:'완료'}).expect(401);
    } finally {db.$client.close();}
  });
});
