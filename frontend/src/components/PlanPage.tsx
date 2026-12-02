import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { request } from '../api/client.ts';
import styles from './PlanPage.module.css';
import { PlanCalendar } from './PlanCalendar.tsx';

type Slot = [time: string, person: string, status: string];
type Day = [date: string, region: string, slots: Slot[]];
type GiftRecipient = { name: string; relation: string; region: string; note: string };
type PeopleIndex = { bySlot: Record<string, string[]>; incomplete: string[]; nonPeople: string[] };
type Plan = { title: string; subtitle: string; sheetUrl: string; days: Day[]; notes: string[]; completed?: Slot[]; gifts?: { fixed: GiftRecipient[]; conditional: GiftRecipient[] }; people?: PeopleIndex; additions?: Record<string, string[]> };
type Override = { base: string; status: string };
type PlanResponse = { plan: Plan | null; syncReady?: boolean; overrides?: Record<string, Override> };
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

export function PlanPage({ shareToken }: { shareToken?: string } = {}) {
  const readOnly = shareToken !== undefined;
  const [filter, setFilter] = useState('all');
  const [month, setMonth] = useState('all');
  const [search, setSearch] = useState('');
  const [legacy, setLegacy] = useState(() => readOnly ? {} : readOverrides());
  const qc = useQueryClient();
  const key = readOnly ? ['shared-plan', shareToken] : ['plan'];
  const q = useQuery({
    queryKey: key,
    queryFn: () => readOnly
      ? request<PlanResponse>('POST', '/api/plan/share', { token: shareToken })
      : request<PlanResponse>('GET', '/api/plan'),
    gcTime: 0,
    retry: false,
    refetchInterval: readOnly ? 10000 : false,
    refetchOnWindowFocus: true,
  });
  const sync = useMutation({
    mutationFn: (payload: { importing: boolean; overrides: Record<string,Override> }) =>
      request<PlanResponse>(payload.importing ? 'POST' : 'PATCH', payload.importing ? '/api/plan/sync' : '/api/plan/status', {overrides:payload.overrides}),
    onSuccess: async (data,payload) => {
      await qc.cancelQueries({queryKey:key});
      qc.setQueryData(key,data);
      if(payload.importing) {
        try { localStorage.removeItem(STORAGE); } catch { /* keep server data authoritative */ }
        setLegacy({});
      }
    },
  });
  if (q.isPending) return <main className={styles.page}>계획 불러오는 중…</main>;
  if (q.isError) return <main className={styles.page}><p role="alert">계획을 불러오지 못했어요.</p><button onClick={() => void q.refetch()}>다시 시도</button></main>;
  const plan = q.data.plan;
  if (!plan) return <main className={styles.page}><h1>Plan</h1><p>아직 등록된 계획이 없어요.</p></main>;
  const syncReady = q.data.syncReady === true;
  const hasLegacy = Object.keys(legacy).length > 0;
  const needsImport = !readOnly && (!syncReady || hasLegacy);
  const overrides = {...(!readOnly ? legacy : {}), ...(q.data.overrides ?? {})};
  function statusOf(slot: Slot) {
    const override = overrides[slotKey(slot)];
    return override?.base === slot[2] && STATUSES.includes(override.status) ? override.status : slot[2];
  }
  function changeStatus(slot: Slot, status: string) {
    if (readOnly || needsImport || sync.isPending || !STATUSES.includes(status)) return;
    sync.mutate({importing:false,overrides:{[slotKey(slot)]:{base:slot[2],status}}});
  }
  const completed = plan.completed ?? [];
  const gifts = plan.gifts ?? { fixed: [], conditional: [] };
  const giftSlot = (person: GiftRecipient): Slot => ['설 선물', person.name, GIFT];
  const giftDone = (person: GiftRecipient) => statusOf(giftSlot(person)) === '완료';
  const people = plan.people ?? { bySlot: {}, incomplete: [], nonPeople: [] };
  const displaySlot = (slot: Slot) => {
    const extra = plan.additions?.[slot[1]] ?? [];
    if (!extra.length) return slot[1];
    const groupStart = slot[1].lastIndexOf(' (');
    return groupStart < 0 ? slot[1]+'·'+extra.join('·') : slot[1].slice(0,groupStart)+'·'+extra.join('·')+slot[1].slice(groupStart);
  };
  const isPreparation = (slot: Slot) => people.nonPeople.includes(slot[1]);
  const slots = plan.days.flatMap(day => day[2]).filter(slot => !isPreparation(slot));
  const counts = (status: string) => slots.filter(s => statusOf(s) === status).length + (status === '완료' ? completed.length + gifts.fixed.filter(giftDone).length : status === GIFT ? gifts.fixed.filter(p => !giftDone(p)).length : 0);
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
  const stages = [
    { status: '가안', label: '연락할 모임', detail: '첫 연락', tone: 'draft' },
    { status: '일정 협의 중', label: '일정 협의 중', detail: '답변·일정 조율', tone: 'negotiating' },
    { status: '확정', label: '일정 확정', detail: '약속 준비', tone: 'confirmed' },
    { status: '완료', label: '완료', detail: '전달 마침', tone: 'done' },
  ];
  const choose = (status: string) => setFilter(current => current === status ? 'all' : status);
  // The progress bar represents the in-person workflow, not gift fulfilment or conditional candidates.
  const meetingCounts = stages.map(stage => slots.filter(slot => statusOf(slot) === stage.status).length + (stage.status === '완료' ? completed.length : 0));
  const meetingTotal = meetingCounts.reduce((sum,n) => sum+n,0);
  const meetingDone = meetingCounts[3] ?? 0;
  const ratio = meetingTotal ? Math.round(meetingDone/meetingTotal*100) : 0;
  const query = search.trim().toLocaleLowerCase('ko-KR');
  const matches = (...values: string[]) => !query || values.join(' ').toLocaleLowerCase('ko-KR').includes(query);
  const months = Array.from(new Set(plan.days.map(day => day[0].slice(0,7)))).sort();
  const filtered = plan.days.map(([date, region, entries]) => ({
    date, region, entries: entries.filter(slot => {
      const statusMatch = filter === 'all' || (!isPreparation(slot) && statusOf(slot) === filter) || (isPreparation(slot) && filter === '기존');
      return statusMatch && matches(date, region, displaySlot(slot), slot[0]);
    }),
  })).filter(day => day.entries.length > 0 && (month === 'all' || day.date.startsWith(month)));
  const showUndated = month === 'all';
  const visibleCompleted = showUndated && (filter === 'all' || filter === '완료') ? completed.filter(slot => matches(slot[1])) : [];
  const visibleGifts = showUndated && (filter === 'all' || filter === GIFT || filter === '완료') ? gifts.fixed.filter(person => matches(person.name,person.relation,person.region,person.note) && (filter === 'all' || (filter === '완료' ? giftDone(person) : !giftDone(person)))) : [];
  const visibleCandidates = showUndated && (filter === 'all' || filter === GIFT || filter === '조건부') ? gifts.conditional.filter(person => matches(person.name,person.relation,person.region,person.note)) : [];
  const selectedLabel = filter === 'all' ? '전체 일정' : stages.find(s => s.status === filter)?.label ?? filter;
  const monthLabel = (value: string) => value.slice(0,4)+'년 '+Number(value.slice(5))+'월';
  return <main className={styles.page}>
    <div className={styles.hero}><div><p className={styles.eyebrow}>{readOnly ? 'PLAN / SHARED · 읽기 전용' : 'PLAN / PRIVATE'}</p><h1>{plan.title}</h1><p>{plan.subtitle}</p></div>
    {!readOnly && <a className={styles.link} href={plan.sheetUrl} target="_blank" rel="noopener noreferrer">명단 관리 ↗</a>}</div>
    <section className={styles.overview} aria-label="청첩장 모임 진행 현황">
      <div className={styles.overviewHead}>
        <div><p className={styles.eyebrow}>MEETING FLOW</p><h2>모임 진행 현황</h2></div>
        <div className={styles.progressSummary}><strong>{ratio}%</strong><span>대면 모임 완료 · {meetingDone}/{meetingTotal}건</span></div>
      </div>
      <div className={styles.flowBar} role="img" aria-label={stages.map((stage,i)=>stage.label+' '+meetingCounts[i]+'건').join(', ')}>
        {stages.map((stage,i)=> <span key={stage.status} data-tone={stage.tone} style={{flexGrow:meetingCounts[i] ?? 0,display:meetingCounts[i] ? undefined : 'none'}}/>)}
      </div>
      <div className={styles.flow} aria-label="진행 단계 필터">
        {stages.map((stage,i)=><button type="button" key={stage.status} className={styles.stage} data-tone={stage.tone} aria-pressed={filter===stage.status} onClick={()=>choose(stage.status)}>
          <span className={styles.stageLabel}><span className={styles.stageDot}/>{stage.label}{i<stages.length-1&&<span className={styles.stageArrow} aria-hidden="true">→</span>}</span>
          <span className={styles.stageNumber}>{counts(stage.status)}<small>건</small><small className={styles.stagePeople}>{headcount(stage.status)}</small></span>
          <span className={styles.stageDetail}>{stage.detail}</span>
        </button>)}
      </div>
      <div className={styles.sideTracks}>
        <button type="button" data-tone="conditional" aria-pressed={filter==='조건부'} onClick={()=>choose('조건부')}><span><strong>조건부</strong><small>대면 여부·권역 결정</small></span><span className={styles.trackCount}>{counts('조건부')}건 <small>{headcount('조건부')}</small></span></button>
        <button type="button" data-tone="gift" aria-pressed={filter===GIFT} onClick={()=>choose(GIFT)}><span><strong>모청+설선물</strong><small>선물 준비·전달 관리</small></span><span className={styles.trackCount}>{headcount(GIFT)}<small>후보 {gifts.conditional.length}명 별도</small></span></button>
      </div>
      <p className={styles.dashboardNote}>진행 막대는 대면 모임 건수 기준 · 단계별 인원은 중복 제거한 후보 포함 인원 · ≥는 구성원 미확정 그룹</p>
    </section>
    <section className={styles.listToolbar} aria-label="일정 찾기">
      <div><h2>{selectedLabel}</h2><p className={styles.hint}>상단 단계를 누르면 해당 목록만 보여요.</p></div>
      <div className={styles.listControls}>
        <input type="search" placeholder="이름·지역 검색" aria-label="이름 또는 지역 검색" value={search} onChange={e=>setSearch(e.target.value)}/>
        <select aria-label="월 선택" value={month} onChange={e=>setMonth(e.target.value)}><option value="all">전체 기간</option>{months.map(m=><option value={m} key={m}>{monthLabel(m)}</option>)}</select>
        <button type="button" aria-pressed={filter==='기존'} onClick={()=>choose('기존')}>기존 일정</button>
        {(filter!=='all'||month!=='all'||search) && <button type="button" onClick={()=>{setFilter('all');setMonth('all');setSearch('');}}>전체 보기</button>}
      </div>
    </section>
    {needsImport && <section className={styles.notes}><h2>공유 동기화 시작</h2><p className={styles.hint}>이 기기의 기존 상태를 서버에 한 번 옮기면 다혜의 공유 화면과 같은 상태를 봅니다. 다른 기기에 이미 저장된 서버 상태는 덮어쓰지 않습니다.</p><div className={styles.listControls}><button type="button" disabled={sync.isPending} onClick={()=>sync.mutate({importing:true,overrides:legacy})}>{sync.isPending?'이전 중…':'동기화 시작 · 기존 상태 이전'}</button></div></section>}
    {readOnly && !syncReady && <p className={styles.hint}>관리자가 동기화를 시작하기 전까지 최초 계획 상태가 표시됩니다.</p>}
    {sync.isError && <p role="alert">상태를 서버에 저장하지 못했어요. 이전 상태는 그대로 유지됩니다. 다시 시도해 주세요.</p>}
    {filter==='all' && <PlanCalendar days={plan.days.map(([date, region, entries])=>({date,region,entries:entries.map(slot=>({time:slot[0],label:displaySlot(slot),status:statusOf(slot),preparation:isPreparation(slot)}))}))} />}
    {months.filter(m => filtered.some(day=>day.date.startsWith(m))).map(m => <section key={m} className={styles.monthSection}><h3>{monthLabel(m)}</h3><div className={styles.days}>{filtered.filter(day=>day.date.startsWith(m)).map(day => <article key={day.date} className={styles.day}>
      <header><time dateTime={day.date}>{new Date(day.date+'T00:00:00+09:00').toLocaleDateString('ko-KR',{month:'long',day:'numeric',weekday:'short',timeZone:'Asia/Seoul'})}</time><span>{day.region}</span></header>
      {day.entries.map((slot,i)=><div className={styles.slot} key={i}><time>{slot[0]}</time><div>{displaySlot(slot)}</div>{slot[2]==='기존'||isPreparation(slot) ? <span data-status="기존">{isPreparation(slot)?'준비':'기존'}</span> : readOnly ? <span data-status={statusOf(slot)}>{statusOf(slot)}</span> : <select disabled={needsImport||sync.isPending} aria-label={displaySlot(slot)+' 상태'} value={statusOf(slot)} data-status={statusOf(slot)} onChange={e=>changeStatus(slot,e.target.value)}>{STATUSES.map(s=><option key={s} value={s}>{s}</option>)}</select>}</div>)}
    </article>)}</div></section>)}
    {visibleCompleted.length>0 && <section className={styles.notes}><h2>Completed · 기존 청모 완료</h2><p className={styles.hint}>완료 날짜가 확인되지 않은 모임</p>{visibleCompleted.map(([time,person],i)=><div className={styles.slot} key={i}><time>{time}</time><div>{person}</div><span data-status="완료">완료</span></div>)}</section>}
    {visibleGifts.length > 0 && <section className={styles.notes}>
      <h2>모청+설선물 명단</h2>
      <p className={styles.hint}>모바일 청첩장과 설 선물 전달 대상 · {readOnly ? '공유된 전달 계획입니다.' : '전달을 마치면 완료로 변경하세요.'}</p>
      <div className={styles.giftGroups}>{Array.from(new Set(visibleGifts.map(p => p.relation))).map(relation => {
        const people = visibleGifts.filter(p => p.relation === relation);
        return people.length > 0 && <article key={relation} className={styles.day}><header><strong>{relation}</strong><span>{people.length}명</span></header>
          {people.map(p => <div className={styles.giftRow} key={p.name}><div><strong>{p.name}</strong><small>{p.region}{p.note ? ' · ' + p.note : ''}</small></div><select disabled={readOnly||needsImport||sync.isPending} aria-label={p.name+' 설 선물 상태'} value={giftDone(p) ? '완료' : GIFT} data-status={giftDone(p) ? '완료' : GIFT} onChange={e=>changeStatus(giftSlot(p),e.target.value)}><option value={GIFT}>{GIFT}</option><option value="완료">완료</option></select></div>)}
        </article>;
      })}</div>
    </section>}
    {visibleCandidates.length > 0 && <section className={styles.notes}><h2>설 선물 조건부 명단 · {visibleCandidates.length}명</h2><p className={styles.hint}>대면 또는 초대 여부 확인 후 전달 결정</p><div className={styles.giftGroups}>{visibleCandidates.map(p => <div className={styles.giftRow} key={p.name}><div><strong>{p.name}</strong><small>{p.relation} · {p.note}</small></div><span>조건부</span></div>)}</div></section>}
    {!filtered.length && !visibleCompleted.length && !visibleGifts.length && !visibleCandidates.length && <p className={styles.hint}>해당 조건의 일정이 없어요.</p>}
    {!readOnly && <details className={styles.notes}><summary>관리 메모 및 저장 안내</summary><p className={styles.hint}>상태 변경은 서버에 저장되어 공유 링크와 동기화됩니다. 구글 시트는 별도 관리표입니다.</p><ul>{plan.notes.map(note=><li key={note}>{note}</li>)}</ul></details>}
  </main>;
}
