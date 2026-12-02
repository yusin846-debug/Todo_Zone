import { useState } from 'react';
import styles from './PlanPage.module.css';

type Entry = { time:string; label:string; status:string; preparation:boolean };
type CalendarDay = { date:string; region:string; entries:Entry[] };
const MONTHS=['2026-12','2027-01','2027-02'];
const END='2027-02-20';
const WEEK=['일','월','화','수','목','금','토'];
const dayKey=(month:string,n:number)=>month+'-'+String(n).padStart(2,'0');
const names={open:'조율 가능',one:'추가 1건 후보',flex:'가안 재조율',busy:'추가 어려움',blocked:'기존 일정·휴식',past:'지난 날짜',outside:'기간 외'} as const;
type Tone=keyof typeof names;
const isMeeting=(e:Entry)=>!e.preparation&&e.status!=='기존'&&e.status!=='모청+설선물';
const isHard=(e:Entry)=>e.status==='확정'||e.status==='완료';
const ranges=(day:CalendarDay,e:Entry)=>{
  const m=e.time.match(/^(\d{1,2})\/(\d{1,2})[~～–-](\d{1,2})$/);
  if(!m)return [day.date];
  const prefix=day.date.slice(0,4)+'-'+m[1]!.padStart(2,'0');
  const from=Number(m[2]),to=Number(m[3]);
  if(from<1||to>31||from>to)return [day.date];
  return Array.from({length:to-from+1},(_,i)=>dayKey(prefix,from+i));
};
export function PlanCalendar({days}:{days:CalendarDay[]}){
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
  const [selected,setSelected]=useState('');
  const [shown,setShown]=useState<string[]>(MONTHS);
  const byDate=new Map<string,{region:string;entries:Entry[]}>();
  for(const day of days)for(const e of day.entries){
    for(const date of ranges(day,e)){
      const item=byDate.get(date)??{region:day.region,entries:[]};
      item.entries.push(e);byDate.set(date,item);
    }
  }
  const wedding=byDate.get(END)??{region:'결혼식',entries:[]};
  wedding.entries.push({time:'종일',label:'결혼식',status:'기존',preparation:false});
  byDate.set(END,wedding);
  function info(date:string){
    const entries=byDate.get(date)?.entries??[];
    const meetings=entries.filter(isMeeting);
    const fixed=meetings.filter(isHard).length;
    const draft=meetings.length-fixed;
    const other=entries.filter(e=>e.status==='기존'||e.preparation);
    let tone:Tone='open';
    const block=other.some(e=>e.time==='종일'||e.time.includes('~')||e.time.includes('～'))||meetings.some(e=>isHard(e)&&e.time==='시간 미정');
    if(date>END)tone='outside';
    else if(date<today)tone='past';
    else if(block)tone='blocked';
    else if(fixed>=2||fixed+other.length>=2)tone='busy';
    else if(meetings.length+other.length>=2)tone=draft?'flex':'busy';
    else if(meetings.length+other.length===1)tone='one';
    return {entries,meetings,fixed,draft,tone,region:byDate.get(date)?.region??''};
  }
  const detail=selected?info(selected):null;
  return <section className={styles.calendarPanel} aria-label="조율 가능한 날짜 달력">
    <div className={styles.calendarHead}><div><p className={styles.eyebrow}>AVAILABILITY</p><h2>언제 만날까?</h2><p>하루 최대 2모임 기준 · 날짜를 눌러 일정 확인</p></div>
    <div className={styles.calendarToggles}>{MONTHS.map(m=><button type="button" key={m} aria-pressed={shown.includes(m)} onClick={()=>setShown(old=>old.includes(m)?(old.length>1?old.filter(x=>x!==m):old):MONTHS.filter(x=>x===m||old.includes(x)))}>{Number(m.slice(5))}월</button>)}</div></div>
    <div className={styles.calendarLegend}>{(['open','one','flex','busy','blocked'] as Tone[]).map(t=><span key={t}><i data-availability={t}/>{names[t]}</span>)}</div>
    <div className={styles.calendarMonths} style={{gridTemplateColumns:'repeat('+shown.length+', minmax(0,1fr))'}}>
      {shown.map(month=>{
        const year=Number(month.slice(0,4)),m=Number(month.slice(5));
        const first=new Date(Date.UTC(year,m-1,1)).getUTCDay();
        const count=new Date(Date.UTC(year,m,0)).getUTCDate();
        const dates=Array.from({length:count},(_,i)=>dayKey(month,i+1));
        const candidates=dates.filter(date=>['open','one','flex'].includes(info(date).tone)).length;
        return <article className={styles.calendarMonth} key={month}><header><strong>{year}년 {m}월</strong><small>후보 {candidates}일</small></header>
          <div className={styles.calendarGrid}>{WEEK.map((w,i)=><span className={styles.calendarWeek} key={w} data-weekend={i===0||i===6}>{w}</span>)}
          {Array.from({length:first},(_,i)=><span key={'empty'+i}/>)}
          {dates.map((date,i)=>{const d=info(date);return <button type="button" key={date} data-availability={d.tone} data-today={date===today} aria-pressed={selected===date} aria-label={date+' '+names[d.tone]+', 모임 '+d.meetings.length+'건'} title={date+' · '+names[d.tone]} disabled={d.tone==='outside'} onClick={()=>setSelected(old=>old===date?'':date)}><span>{i+1}</span><small>{d.meetings.length?d.meetings.length+'건':d.entries.length?'일정':'·'}</small></button>})}</div>
        </article>;
      })}
    </div>
    {detail&&<div className={styles.calendarDetail}><div className={styles.calendarDetailHead}><strong>{selected} · {names[detail.tone]}</strong><button type="button" onClick={()=>setSelected('')} aria-label="날짜 상세 닫기">닫기</button></div>
      {detail.region&&<p>{detail.region}</p>}{detail.entries.length?detail.entries.map((e,i)=><div className={styles.calendarDetailRow} key={i}><time>{e.time}</time><span>{e.label}</span><small>{e.preparation?'준비':e.status}</small></div>):<p>Plan에 등록된 일정이 없어요.</p>}
      {detail.tone==='one'&&<p>추가 모임 1건을 검토할 수 있어요. 이동 및 실제 시간 확인 필요.</p>}{detail.tone==='flex'&&<p>기존 가안 또는 조건부 일정을 옮기면 추가 조율할 수 있어요.</p>}
    </div>}
    <p className={styles.dashboardNote}>Plan에 등록된 일정 기준의 참고용 달력입니다. 구글 캘린더 실시간 연동은 아니며, 상대방 가능 시간·이동 시간은 별도로 확인해야 합니다. 2월 20일 결혼식 이후는 제외합니다.</p>
  </section>;
}
