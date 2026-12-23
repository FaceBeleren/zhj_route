import {validPoint} from './parkingOwnership.js'
import {makeCalendar,suggestion,scheduleLabel,validSchedule,shiftDate} from './workSchedule.js'

const median=a=>a.slice().sort((a,b)=>a-b)[Math.floor(a.length/2)]
const mode=(a,fallback)=>{
 const n=new Map()
 for(const x of a)n.set(x,(n.get(x)||0)+1)
 return [...n.keys()].sort((x,y)=>n.get(y)-n.get(x)||x-y)[0]??fallback
}
const time=t=>Math.floor((t+28800000)/60000)%1440
const point=r=>({key:r.key,name:r.name,latitude:r.latitude,longitude:r.longitude,minutes:r.minutes??r.avgStop??0})
export function previewTasks(rows,start,minDays){
 return makeCalendar(rows.filter(r=>(r.schedule||r.active>=minDays)&&validPoint(r)),start)
}
export function defaults(work,stats){
 const most=types=>stats.rows.filter(r=>types.includes(r.type)&&validPoint(r)).sort((a,b)=>b.active-a.active)[0]?.key||''
 const first=new Map()
 for(const v of stats.visits)if(v.type==='collect'&&!first.has(v.day))first.set(v.day,time(v.start))
 const start=Math.max(0,(median([...first.values()])??240)-15)
 return {start:shiftDate(work.params.endDate,1),base:most(['base']),dump:most(['station','disposal']),
  departure:String(Math.floor(start/60)).padStart(2,'0')+':'+String(start%60).padStart(2,'0'),speed:25,minDays:3,road:false}
}

// 每个位置的第 n 次访问独立取趟次和趟内相对位置，不用偶发的二访替代首次。
export function buildDraft(work,stats,options){
 const {start,minDays,base,dump,departure,speed}=options
 if(work.params.carCodes.length!==1)throw Error('请在停车分析中单选一辆车，避免合并多辆车的任务。')
 if(!start||!departure||!Number.isInteger(minDays)||minDays<1||!(speed>0))throw Error('请填写开始日期、发车时间、有效速度和最少出现天数。')
 const valid=new Set(work.days.filter(d=>!d.status).map(d=>d.day))
 if(!valid.size)throw Error('没有有效作业日。')
 const visits=stats.visits.filter(v=>valid.has(v.day)&&v.type==='collect')
 const samples=new Map(),seen=new Map(),excluded=[],warnings=[]
 for(const v of visits){
  const k=v.day+'|'+v.key,n=(seen.get(k)||0)+1
  seen.set(k,n)
  const id=v.key+'#'+n
  if(!samples.has(id))samples.set(id,[])
  samples.get(id).push(v)
 }
 const byKey=new Map(stats.rows.map(r=>[r.key,r]))
 const endpoints=[byKey.get(base),byKey.get(dump)]
 if(endpoints.some(x=>!x||!validPoint(x)))throw Error('请选择有坐标的车队和卸料点。')
 const calendar=previewTasks(stats.rows,start,minDays)
 const slots=[]
 for(const r of stats.rows){
  if(r.type==='unknown'){excluded.push(r.name+' · 用途待确认');continue}
  if(r.type!=='collect')continue
  const s=suggestion(r)
  if(!r.schedule&&r.active<minDays){excluded.push(r.name+' · 仅 '+r.active+' 天');continue}
  if(!validSchedule(s)){excluded.push(r.name+' · 频次待确认');continue}
  if(!validPoint(r)){excluded.push(r.name+' · 缺少坐标');continue}
  const days=calendar.map(d=>d.tasks.some(t=>t.key===r.key))
  if(!days.some(Boolean))continue
  if(s.count>Math.max(1,...Object.values(r.counts))&&s.count>30)throw Error(r.name+' 单日次数异常，请复核。')
  const first=samples.get(r.key+'#1')||[]
  for(let n=1;n<=s.count;n++){
   const id=r.key+'#'+n,all=samples.get(id)||[]
   const known=all.filter(v=>v.tripKnown)
   const rule=r.rules||{}
   const trip=rule.tripMode==='fixed'||rule.tripMode==='prefer'?Number(rule.trip):mode(known.map(v=>v.trip),mode(first.map(v=>v.trip),1))
   if(!Number.isInteger(trip)||trip<1)throw Error(r.name+' 趟次无效')
   const segment=all.filter(v=>v.trip===trip)
   const ranks=segment.map(v=>(v.rank-1)/Math.max(1,v.size-1))
   if(!known.length&&rule.tripMode!=='fixed')warnings.push(r.name+' · 缺少卸料分趟证据，暂列第 '+trip+' 趟')
   slots.push({...point(r),id,n,trip,days,daily:days.every(Boolean),frequency:scheduleLabel(s),
    confirmed:!!r.schedule,volume:r.volume,rule,support:all.length,
    rank:median(ranks)??.5,arrival:median(segment.map(v=>time(v.start)))??r.arrival??1440})
  }
 }
 if(!slots.length)throw Error('本周期没有可排任务，请先确认位置用途及频次。')
 slots.sort((a,b)=>a.trip-b.trip||a.rank-b.rank||a.arrival-b.arrival||a.n-b.n)
 // 同一位置二次访问若在历史排序中前置，将访问编号按出现顺序校正。
 for(const key of new Set(slots.map(s=>s.key))){
  slots.filter(s=>s.key===key).forEach((s,i)=>{s.n=i+1;s.id=s.key+'#'+s.n})
 }
 const pending=work.records.filter(r=>['none','pending'].includes(r.state)).length
 if(pending)warnings.push(pending+' 条未归属或待确认停车未纳入')
 const [h,m]=departure.split(':').map(Number)
 return {slots,base:point(endpoints[0]),dump:point(endpoints[1]),calendar:calendar.map(d=>d.day),excluded,warnings,
   departure:h*60+m,speed,options:{...options}}
}
