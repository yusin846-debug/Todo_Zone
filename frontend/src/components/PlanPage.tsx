import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { request } from '../api/client.ts';
import styles from './PlanPage.module.css';

type Slot = [time: string, person: string, status: string];
type Day = [date: string, region: string, slots: Slot[]];
type Plan = { title: string; subtitle: string; sheetUrl: string; days: Day[]; notes: string[] };

export function PlanPage() {
  const [filter, setFilter] = useState('all');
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
  const slots = plan.days.flatMap(day => day[2]);
  const filtered = plan.days.map(([date, region, entries]) => ({
    date, region, entries: entries.filter(slot => filter === 'all' || slot[2] === filter),
  })).filter(day => day.entries.length > 0);
  return <main className={styles.page}>
    <div className={styles.hero}><div><p className={styles.eyebrow}>PLAN / PRIVATE</p><h1>{plan.title}</h1><p>{plan.subtitle}</p></div>
    <a className={styles.link} href={plan.sheetUrl} target="_blank" rel="noopener noreferrer">명단 관리 ↗</a></div>
    <div className={styles.metrics}>
      <div><small>일정 확정</small><strong>{slots.filter(s => s[2] === '확정').length}</strong></div>
      <div><small>추천 가안</small><strong>{slots.filter(s => s[2] === '가안').length}</strong></div>
      <div><small>조건부</small><strong>{slots.filter(s => s[2] === '조건부').length}</strong></div>
    </div>
    <nav className={styles.filters} aria-label="계획 상태">{[['all','전체'],['확정','확정'],['가안','가안'],['조건부','조건부'],['기존','기존 일정']].map(([value,label])=><button type="button" key={value} aria-pressed={filter===value} onClick={()=>setFilter(value!)}>{label}</button>)}</nav>
    <div className={styles.days}>{filtered.map(day => <article key={day.date} className={styles.day}>
      <header><time dateTime={day.date}>{new Date(day.date+'T00:00:00+09:00').toLocaleDateString('ko-KR',{month:'long',day:'numeric',weekday:'short',timeZone:'Asia/Seoul'})}</time><span>{day.region}</span></header>
      {day.entries.map(([time,person,status],i)=><div className={styles.slot} key={i}><time>{time}</time><div>{person}</div><span data-status={status}>{status}</span></div>)}
    </article>)}</div>
    <aside className={styles.notes}><h2>Notes</h2><ul>{plan.notes.map(note=><li key={note}>{note}</li>)}</ul></aside>
  </main>;
}
