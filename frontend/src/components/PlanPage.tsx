import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { request } from '../api/client.ts';
import styles from './PlanPage.module.css';

type Slot = [time: string, person: string, status: string];
type Day = [date: string, region: string, slots: Slot[]];
type GiftRecipient = { name: string; relation: string; region: string; note: string };
type PeopleIndex = { bySlot: Record<string, string[]>; incomplete: string[]; nonPeople: string[] };
type Plan = { title: string; subtitle: string; sheetUrl: string; days: Day[]; notes: string[]; completed?: Slot[]; gifts?: { fixed: GiftRecipient[]; conditional: GiftRecipient[] }; people?: PeopleIndex };
type Override = { base: string; status: string };
const STORAGE = 'todo-zone-plan-status-v1';
const GIFT = '모청+설선물';
const STATUSES = ['가안', '일정 협의 중', '확정', '조건부', '완료', GIFT];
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
  const gifts = plan.gifts ?? { fixed: [], conditional: [] };
  const giftSlot = (person: GiftRecipient): Slot => ['설 선물', person.name, GIFT];
  const giftDone = (person: GiftRecipient) => statusOf(giftSlot(person)) === '완료';
  const slots = plan.days.flatMap(day => day[2]);
  const counts = (status: string) => slots.filter(s => statusOf(s) === status).length + (status === '완료' ? completed.length + gifts.fixed.filter(giftDone).length : status === GIFT ? gifts.fixed.filter(p => !giftDone(p)).length : 0);
  const people = plan.people ?? { bySlot: {}, incomplete: [], nonPeople: [] };
  function headcount(status: string) {
    const names = new Set<string>();
    let incomplete = false;
    function add(slot: Slot) {
      if (people.nonPeople.includes(slot[1])) return;
      const members = people.bySlot[slot[1]];
      if (!members || people.incomplete.includes(slot[1])) incomplete = true;
      members?.forEach(name => names.add(name));
    }
    slots.filter(slot => statusOf(slot) === status).forEach(add);
    if (status === '완료') {
      completed.forEach(add);
      gifts.fixed.filter(giftDone).forEach(person => names.add(person.name));
    }
    if (status === GIFT) gifts.fixed.filter(person => !giftDone(person)).forEach(person => names.add(person.name));
    return (incomplete ? '≥ ' : '') + names.size + '명';
  }
  const filtered = plan.days.map(([date, region, entries]) => ({
    date, region, entries: entries.filter(slot => filter === 'all' || statusOf(slot) === filter),
  })).filter(day => day.entries.length > 0);
  return <main className={styles.page}>
    <div className={styles.hero}><div><p className={styles.eyebrow}>PLAN / PRIVATE</p><h1>{plan.title}</h1><p>{plan.subtitle}</p></div>
    <a className={styles.link} href={plan.sheetUrl} target="_blank" rel="noopener noreferrer">명단 관리 ↗</a></div>
    <div className={styles.metrics}>
      {['가안','일정 협의 중','확정','조건부','완료',GIFT].map(status => <div key={status}><small>{status}</small><strong>{counts(status)}</strong><small className={styles.headcount}>{headcount(status)}</small></div>)}
    </div>
    <nav className={styles.filters} aria-label="계획 상태">{[['all','전체'],['가안','가안'],['일정 협의 중','일정 협의 중'],['확정','확정'],['조건부','조건부'],['완료','완료'],[GIFT,GIFT],['기존','기존 일정']].map(([value,label])=><button type="button" key={value} aria-pressed={filter===value} onClick={()=>setFilter(value!)}>{label}{value !== 'all' && value !== '기존' ? ' · ' + counts(value!) : ''}{value !== 'all' && value !== '기존' && <small className={styles.filterCount}>{headcount(value!)}</small>}</button>)}</nav>
    <p className={styles.hint}>상태 태그를 눌러 변경하세요. 작은 숫자는 단계별 중복 제거 인원(조건부 후보 포함)이며, ≥는 구성원 미확정 그룹을 뜻합니다. 설 선물 후보 목록은 실제 계획에 배정되기 전까지 별도 집계합니다. 변경한 상태는 이 브라우저에 저장되며 명단 관리표와 자동 동기화되지 않습니다.</p>
    {storageError && <p role="alert">상태를 저장하지 못했어요. 브라우저 저장 설정을 확인해 주세요.</p>}
    <div className={styles.days}>{filtered.map(day => <article key={day.date} className={styles.day}>
      <header><time dateTime={day.date}>{new Date(day.date+'T00:00:00+09:00').toLocaleDateString('ko-KR',{month:'long',day:'numeric',weekday:'short',timeZone:'Asia/Seoul'})}</time><span>{day.region}</span></header>
      {day.entries.map((slot,i)=><div className={styles.slot} key={i}><time>{slot[0]}</time><div>{slot[1]}</div>{slot[2]==='기존' ? <span data-status="기존">기존</span> : <select aria-label={slot[1]+' 상태'} value={statusOf(slot)} data-status={statusOf(slot)} onChange={e=>changeStatus(slot,e.target.value)}>{STATUSES.map(s=><option key={s} value={s}>{s}</option>)}</select>}</div>)}
    </article>)}</div>
    {(filter==='all'||filter==='완료') && completed.length>0 && <section className={styles.notes}><h2>Completed · 기존 청모 완료</h2><p className={styles.hint}>완료 날짜가 확인되지 않은 모임</p>{completed.map(([time,person],i)=><div className={styles.slot} key={i}><time>{time}</time><div>{person}</div><span data-status="완료">완료</span></div>)}</section>}
    {(filter === 'all' || filter === GIFT || filter === '완료') && gifts.fixed.length > 0 && <section className={styles.notes}>
      <h2>모청+설선물 · {gifts.fixed.length}명</h2>
      <p className={styles.hint}>모바일 청첩장과 설 선물 전달 대상 · 전달을 마치면 완료로 변경하세요.</p>
      <div className={styles.giftGroups}>{Array.from(new Set(gifts.fixed.map(p => p.relation))).map(relation => {
        const people = gifts.fixed.filter(p => p.relation === relation && (filter === 'all' || (filter === '완료' ? giftDone(p) : !giftDone(p))));
        return people.length > 0 && <article key={relation} className={styles.day}><header><strong>{relation}</strong><span>{people.length}명</span></header>
          {people.map(p => <div className={styles.giftRow} key={p.name}><div><strong>{p.name}</strong><small>{p.region}{p.note ? ' · ' + p.note : ''}</small></div><select aria-label={p.name+' 설 선물 상태'} value={giftDone(p) ? '완료' : GIFT} data-status={giftDone(p) ? '완료' : GIFT} onChange={e=>changeStatus(giftSlot(p),e.target.value)}><option value={GIFT}>{GIFT}</option><option value="완료">완료</option></select></div>)}
        </article>;
      })}</div>
      {filter !== '완료' && gifts.conditional.length > 0 && <><h3>조건부 대상 · {gifts.conditional.length}명</h3><p className={styles.hint}>대면 또는 초대 여부 확인 후 전달 결정</p><div className={styles.giftGroups}>{gifts.conditional.map(p => <div className={styles.giftRow} key={p.name}><div><strong>{p.name}</strong><small>{p.relation} · {p.note}</small></div><span>조건부</span></div>)}</div></>}
    </section>}
    {!filtered.length && filter !== GIFT && !(filter==='완료' && (completed.length || gifts.fixed.some(giftDone))) && <p className={styles.hint}>해당 상태의 모임이 없어요.</p>}
    <aside className={styles.notes}><h2>Notes</h2><ul>{plan.notes.map(note=><li key={note}>{note}</li>)}</ul></aside>
  </main>;
}
