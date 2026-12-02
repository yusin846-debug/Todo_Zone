import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { request } from '../api/client.ts';
import styles from './PlanPage.module.css';

type Slot = [time: string, person: string, status: string];
type Day = [date: string, region: string, slots: Slot[]];
type Plan = { title: string; subtitle: string; sheetUrl: string; days: Day[]; notes: string[]; completed?: Slot[] };
type Override = { base: string; status: string };
const STORAGE = 'todo-zone-plan-status-v1';
const STATUSES = ['가안', '일정 협의 중', '확정', '조건부', '완료'];
function readOverrides(): Record<string, Override> {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE) ?? '{}');
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch { return {}; }
}
function slotKey(slot: Slot) {
  // Store only a non-descriptive identifier and a status in this browser.
  let hash = 2166136261;
  for (const c of slot[1]) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
  return (hash >>> 0).toString(16);
}

export function PlanPage() {
  const [filter, setFilter] = useState('all');
  const [overrides, setOverrides] = useState(readOverrides);
  const [storageError, setStorageError] = useState(false);
  const q = useQuery({
    queryKey: ['plan'],
    queryFn: () => request<{ plan: Plan | null }>('GET', '/api/plan'),
    gcTime: 0,
    retry: false,
  });
  if (q.isPending) return <main className={styles.page}>계획 불러오는 중…</main>;
  if (q.isError) return <main className={styles.page}><p role="alert">계획을 불러오지 못했어요.</p><button onClick={() => void q.refetch()}>다시 시도</button></main>;
  const plan = q.data.plan;
  if (!plan) return <main className={styles.page}><h1>Plan</h1><p>아직 등록된 계획이 없어요.</p></main>;
  function statusOf(slot: Slot) {
    const override = overrides[slotKey(slot)];
    return override?.base === slot[2] && STATUSES.includes(override.status) ? override.status : slot[2];
  }
  function changeStatus(slot: Slot, status: string) {
    if (!STATUSES.includes(status)) return;
    const next = { ...overrides, [slotKey(slot)]: { base: slot[2], status } };
    try {
      localStorage.setItem(STORAGE, JSON.stringify(next));
      setOverrides(next);
      setStorageError(false);
    } catch { setStorageError(true); }
  }
  const completed = plan.completed ?? [];
  const slots = plan.days.flatMap(day => day[2]);
  const counts = (status: string) => slots.filter(s => statusOf(s) === status).length + (status === '완료' ? completed.length : 0);
  const filtered = plan.days.map(([date, region, entries]) => ({
    date, region, entries: entries.filter(slot => filter === 'all' || statusOf(slot) === filter),
  })).filter(day => day.entries.length > 0);
  return <main className={styles.page}>
    <div className={styles.hero}><div><p className={styles.eyebrow}>PLAN / PRIVATE</p><h1>{plan.title}</h1><p>{plan.subtitle}</p></div>
    <a className={styles.link} href={plan.sheetUrl} target="_blank" rel="noopener noreferrer">명단 관리 ↗</a></div>
    <div className={styles.metrics}>
      {['가안','일정 협의 중','확정','조건부','완료'].map(status => <div key={status}><small>{status}</small><strong>{counts(status)}</strong></div>)}
    </div>
    <nav className={styles.filters} aria-label="계획 상태">{[['all','전체'],['가안','가안'],['일정 협의 중','일정 협의 중'],['확정','확정'],['조건부','조건부'],['완료','완료'],['기존','기존 일정']].map(([value,label])=><button type="button" key={value} aria-pressed={filter===value} onClick={()=>setFilter(value!)}>{label}{value !== 'all' && value !== '기존' ? ' · ' + counts(value!) : ''}</button>)}</nav>
    <p className={styles.hint}>상태 태그를 눌러 변경하세요. 변경한 상태는 이 브라우저에 저장됩니다. 명단 관리표와 자동 동기화되지 않습니다.</p>
    {storageError && <p role="alert">상태를 저장하지 못했어요. 브라우저 저장 설정을 확인해 주세요.</p>}
    <div className={styles.days}>{filtered.map(day => <article key={day.date} className={styles.day}>
      <header><time dateTime={day.date}>{new Date(day.date+'T00:00:00+09:00').toLocaleDateString('ko-KR',{month:'long',day:'numeric',weekday:'short',timeZone:'Asia/Seoul'})}</time><span>{day.region}</span></header>
      {day.entries.map((slot,i)=><div className={styles.slot} key={i}><time>{slot[0]}</time><div>{slot[1]}</div>{slot[2]==='기존' ? <span data-status="기존">기존</span> : <select aria-label={slot[1]+' 상태'} value={statusOf(slot)} data-status={statusOf(slot)} onChange={e=>changeStatus(slot,e.target.value)}>{STATUSES.map(s=><option key={s} value={s}>{s}</option>)}</select>}</div>)}
    </article>)}</div>
    {(filter==='all'||filter==='완료') && completed.length>0 && <section className={styles.notes}><h2>Completed · 기존 청모 완료</h2><p className={styles.hint}>완료 날짜가 확인되지 않은 모임</p>{completed.map(([time,person],i)=><div className={styles.slot} key={i}><time>{time}</time><div>{person}</div><span data-status="완료">완료</span></div>)}</section>}
    {!filtered.length && !(completed.length && (filter==='all'||filter==='완료')) && <p className={styles.hint}>해당 상태의 모임이 없어요.</p>}
    <aside className={styles.notes}><h2>Notes</h2><ul>{plan.notes.map(note=><li key={note}>{note}</li>)}</ul></aside>
  </main>;
}
