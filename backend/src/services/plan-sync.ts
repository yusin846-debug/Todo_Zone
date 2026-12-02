import type { Db } from '../db/client.ts';
import { invalid } from '../errors.ts';

type Slot = [string, string, string];
type Plan = { days: [string,string,Slot[]][]; gifts?: { fixed: { name: string }[] }; people?: { nonPeople: string[] } };
type Override = { base: string; status: string };
const STATUSES = new Set(['가안','일정 협의 중','확정','조건부','완료','모청+설선물']);
function keyOf(label: string) {
  let hash = 2166136261;
  for (const c of label) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
  return (hash >>> 0).toString(16);
}
function allowed(plan: Plan | null) {
  const entries = new Map<string, string>();
  if (!plan) return entries;
  for (const [, , slots] of plan.days)
    for (const slot of slots)
      if (STATUSES.has(slot[2]) && !plan.people?.nonPeople?.includes(slot[1]))
        entries.set(keyOf(slot[1]), slot[2]);
  for (const gift of plan.gifts?.fixed ?? []) entries.set(keyOf(gift.name), '모청+설선물');
  return entries;
}
export async function planSyncReady(db: Db) {
  const result = await db.$client.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='wedding_plan_status'");
  return result.rows.length === 1;
}
// Only the explicit authenticated setup action calls this; no production startup migration.
// The new table is independent of existing Card, Project, auth and agent tables.
export async function initializePlanSync(db: Db) {
  if (await planSyncReady(db)) return;
  await db.$client.execute(`CREATE TABLE IF NOT EXISTS wedding_plan_status (
    id TEXT PRIMARY KEY, base TEXT NOT NULL, status TEXT NOT NULL
  )`);
}
export async function readPlanOverrides(db: Db, plan: Plan | null): Promise<Record<string, Override>> {
  const valid = allowed(plan);
  const result = await db.$client.execute('SELECT id, base, status FROM wedding_plan_status');
  const overrides: Record<string, Override> = {};
  for (const row of result.rows) {
    const id = String(row.id), base = String(row.base), status = String(row.status);
    if (valid.get(id) === base && STATUSES.has(status)) overrides[id] = {base,status};
  }
  return overrides;
}
export async function savePlanOverrides(db: Db, plan: Plan, input: unknown, importing: boolean) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw invalid('상태 형식이 올바르지 않아요.');
  const entries = Object.entries(input);
  if (entries.length > 300) throw invalid('한 번에 너무 많은 상태를 보냈어요.');
  const valid = allowed(plan);
  const writes = [];
  for (const [id, value] of entries) {
    const v = value as Partial<Override> | null;
    if (!/^[0-9a-f]{1,8}$/.test(id) || !v || typeof v.base !== 'string' || typeof v.status !== 'string' || !STATUSES.has(v.status) || valid.get(id) !== v.base) {
      if (importing) continue; // Old local entries for obsolete plan slots are ignored.
      throw invalid('계획 상태가 달라졌어요. 새로고침해 주세요.');
    }
    if (v.base === '모청+설선물' && v.status !== '완료' && v.status !== '모청+설선물') {
      if (importing) continue;
      throw invalid('선물 상태는 전달 예정 또는 완료만 선택할 수 있어요.');
    }
    writes.push({sql: importing
      ? 'INSERT INTO wedding_plan_status (id,base,status) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET base=excluded.base,status=excluded.status WHERE wedding_plan_status.base<>excluded.base'
      : 'INSERT INTO wedding_plan_status (id,base,status) VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET base=excluded.base,status=excluded.status',
      args:[id,v.base,v.status]});
  }
  if (writes.length) await db.$client.batch(writes,'write');
}
