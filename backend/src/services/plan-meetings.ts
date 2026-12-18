import { createHash, timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import type { Db } from '../db/client.ts';
import { invalid } from '../errors.ts';
import { initializePlanSync, planSyncReady, readPlanOverrides } from './plan-sync.ts';

export type Slot = [string, string, string];
export type Day = [string, string, Slot[]];
export type MeetingPlan = {
  days: Day[];
  people: { bySlot: Record<string, string[]>; incomplete: string[]; nonPeople: string[] };
  completed?: Slot[];
  additions?: Record<string, string[]>;
  gifts?: { fixed: { name: string }[]; conditional?: { name: string }[] };
};
const STATUSES = ['가안', '일정 협의 중', '확정', '조건부', '완료'] as const;
const statuses = new Set<string>(STATUSES);
const text = (max: number) => z.string().trim().min(1).max(max);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(value => {
  const parsed = new Date(value + 'T00:00:00Z');
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, '날짜가 올바르지 않아요.');
const inputSchema = z.object({
  label: text(100),
  date: date.optional(),
  time: text(40).optional(),
  region: text(80).optional(),
  status: z.enum(STATUSES).optional(),
  people: z.array(text(100)).max(60).optional(),
}).strict();
function keyOf(label: string) {
  let hash = 2166136261;
  for (const c of label) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
  return (hash >>> 0).toString(16);
}
async function ready(db: Db) {
  const result = await db.$client.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='wedding_plan_meetings'");
  return result.rows.length === 1;
}
// Only an explicitly authenticated write prepares the independent table. Reads do not run DDL.
async function initialize(db: Db) {
  await db.$client.execute(`CREATE TABLE IF NOT EXISTS wedding_plan_meetings (
    label TEXT PRIMARY KEY, date TEXT NOT NULL, region TEXT NOT NULL, time TEXT NOT NULL,
    base_status TEXT NOT NULL, people_json TEXT NOT NULL
  )`);
  await initializePlanSync(db);
}
function matches(plan: MeetingPlan, label: string) {
  return plan.days.flatMap(day => day[2].filter(slot => slot[1] === label).map(slot => ({day, slot})));
}
export async function mergeMeetingChanges(db: Db, plan: MeetingPlan) {
  if (!(await ready(db))) return;
  const { rows } = await db.$client.execute('SELECT label,date,region,time,base_status,people_json FROM wedding_plan_meetings');
  for (const row of rows) {
    const label = String(row.label);
    const previous = matches(plan,label);
    // Avoid changing a preparation, a gift, or a label whose identity is ambiguous.
    if (previous.length > 1 || plan.people.nonPeople.includes(label) ||
        plan.completed?.some(slot => slot[1] === label) ||
        [...(plan.gifts?.fixed ?? []), ...(plan.gifts?.conditional ?? [])].some(gift => gift.name === label)) continue;
    const existing = previous[0];
    if (existing && !statuses.has(existing.slot[2])) continue;
    if (existing) existing.day[2].splice(existing.day[2].indexOf(existing.slot), 1);
    let target = plan.days.find(day => day[0] === String(row.date));
    if (!target) { target = [String(row.date),String(row.region),[]]; plan.days.push(target); }
    // Region is shared by a day; preserve the existing day's region rather than rewriting unrelated meetings.
    target[2].push([String(row.time),label,existing?.slot[2] ?? String(row.base_status)]);
    const original = plan.people.bySlot[label] ?? [];
    const next = JSON.parse(String(row.people_json)) as string[];
    // Preserve the stable label used for status keys, while showing newly added attendees in Plan.
    if (existing && plan.additions) {
      const newNames = next.filter(name => !original.includes(name) && !label.includes(name));
      plan.additions[label] = [...new Set([...(plan.additions[label] ?? []), ...newNames])].filter(name => next.includes(name));
    }
    plan.people.bySlot[label] = next;
    if (!plan.people.bySlot[label].length && !plan.people.incomplete.includes(label)) plan.people.incomplete.push(label);
  }
}
export function meetingRoutes(db: Db, getPlan: () => Promise<MeetingPlan | null>) {
  const router = Router();
  router.use((req,res,next) => {
    res.set('Cache-Control','private, no-store');
    res.set('Referrer-Policy','no-referrer');
    const secretHash = process.env.WEDDING_PLAN_API_KEY_HASH ?? '';
    if (!/^[a-f0-9]{64}$/.test(secretHash)) return res.status(503).json({error:{code:'UNAVAILABLE',message:'청모 API가 활성화되지 않았어요.'}});
    const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(req.get('authorization') ?? '');
    if (!match || !timingSafeEqual(createHash('sha256').update(match[1]!).digest(),Buffer.from(secretHash,'hex'))) {
      return res.status(401).json({error:{code:'UNAUTHORIZED',message:'유효한 청모 API 키가 필요해요.'}});
    }
    next();
  });
  async function list(plan: MeetingPlan) {
    const overrides = await planSyncReady(db) ? await readPlanOverrides(db,plan) : {};
    return plan.days.flatMap(([date,region,slots]) => slots.filter(slot => statuses.has(slot[2]) && !plan.people.nonPeople.includes(slot[1])).map(([time,label,base]) => ({label,date,region,time,status:overrides[keyOf(label)]?.base === base ? overrides[keyOf(label)]!.status : base,people:plan.people.bySlot[label] ?? []})));
  }
  router.get('/meetings', async (_req,res) => {
    const plan = await getPlan();
    if (!plan) return res.sendStatus(404);
    return res.json({meetings:await list(plan)});
  });
  router.put('/meetings', async (req,res) => {
    const data = inputSchema.parse(req.body);
    const plan = await getPlan();
    if (!plan) return res.sendStatus(404);
    const entries = matches(plan,data.label);
    if (entries.length > 1 || plan.people.nonPeople.includes(data.label) ||
        plan.completed?.some(slot => slot[1] === data.label) ||
        [...(plan.gifts?.fixed ?? []), ...(plan.gifts?.conditional ?? [])].some(gift => gift.name === data.label)) throw invalid('모임 이름이 중복되거나 청모가 아니에요.');
    const current = entries[0];
    if (current && !statuses.has(current.slot[2])) throw invalid('청모 일정만 변경할 수 있어요.');
    if (!current && (!data.date || !data.time || !data.status)) throw invalid('새 모임에는 날짜, 시간, 상태가 필요해요. 시간 미정은 미정으로 입력해 주세요.');
    // The legacy UI uses a label hash to identify status; reject any collision before writing.
    if (plan.days.some(day => day[2].some(slot => slot[1] !== data.label && keyOf(slot[1]) === keyOf(data.label))) || (plan.gifts?.fixed ?? []).some(gift => gift.name !== data.label && keyOf(gift.name) === keyOf(data.label))) throw invalid('이 이름은 기존 일정과 충돌해요. 다른 이름을 사용해 주세요.');
    const nextDate = data.date ?? current!.day[0];
    const nextTime = data.time ?? current!.slot[0];
    const nextRegion = plan.days.find(day => day[0] === nextDate)?.[1] ?? data.region ?? (current?.day[0] === nextDate ? current.day[1] : '미정');
    const baseStatus = current?.slot[2] ?? data.status!;
    const nextPeople = [...new Set(data.people ?? plan.people.bySlot[data.label] ?? [])];
    await initialize(db);
    const writes: {sql:string;args:string[]}[] = [{sql:`INSERT INTO wedding_plan_meetings(label,date,region,time,base_status,people_json) VALUES (?,?,?,?,?,?) ON CONFLICT(label) DO UPDATE SET date=excluded.date,region=excluded.region,time=excluded.time,people_json=excluded.people_json`,args:[data.label,nextDate,nextRegion,nextTime,baseStatus,JSON.stringify(nextPeople)]}];
    if (data.status) writes.push({sql:`INSERT INTO wedding_plan_status (id,base,status) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET base=excluded.base,status=excluded.status`,args:[keyOf(data.label),baseStatus,data.status]});
    await db.$client.batch(writes,'write');
    const updated = await getPlan();
    const meeting = updated && (await list(updated)).find(item => item.label === data.label);
    if (!meeting) return res.status(500).json({error:{code:'INTERNAL',message:'저장 결과를 확인하지 못했어요.'}});
    return res.status(current ? 200 : 201).json({meeting});
  });
  // This key never reaches the owner-session routes, the Board, or the Agent.
  router.use((_req,res) => res.sendStatus(404));
  return router;
}
