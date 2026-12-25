import {meters,validPoint} from './parkingOwnership.js'
import {flowTimeMillis} from './flowGpsLayers.js'
import {parkingDay} from './parkingTimeline.js'
import {edgeCosts} from './workRoadCosts.js'

// 不改变历史任务、首末访问和辅助停靠，只在同一趟内套用已有模板。
// 第 n 次访问独立匹配。未入模板或趟次不同的访问保留原位。
export function replayOrders(items,slots,plan){
 const seen=new Map()
 const visits=items.map((v,i)=>{
  const n=(seen.get(v.key)||0)+1
  seen.set(v.key,n)
  const slot=slots.findIndex(s=>s.key===v.key&&s.n===n&&s.trip===v.trip)
  return {v,slot,fixed:!i||i===items.length-1||v.type!=='collect'||slot<0}
 })
 function project(order){
  const positions=new Map(order.map((k,i)=>[k,i]))
  const sorted=items.slice()
  const groups=new Map()
  visits.forEach(({v,fixed},i)=>{
   if(fixed)return
   if(!groups.has(v.trip))groups.set(v.trip,[])
   groups.get(v.trip).push(i)
  })
  for(const group of groups.values()){
   const ids=group.slice().sort((a,b)=>positions.get(visits[a].slot)-positions.get(visits[b].slot))
   group.forEach((index,j)=>{sorted[index]=items[ids[j]]})
  }
  return sorted
 }
 return {routes:[items,project(plan.original),project(plan.order)],
  unmatched:visits.filter(x=>x.slot<0&&x.v.type==='collect').length}
}

export function trackLength(points,start,end){
 const samples=points.filter(validPoint).map(p=>({...p,time:flowTimeMillis(p.equipmentTime)}))
  .filter(p=>p.time!=null&&p.time>=start&&p.time<=end).sort((a,b)=>a.time-b.time)
 const limit=300000
 if(samples.length<2)return {gps:null,note:'GPS 样本不足'}
 let distance=0,prev=samples[0],gap=prev.time-start>limit
 for(const p of samples.slice(1)){
  const dt=p.time-prev.time
  if(!dt)continue
  const m=meters(prev,p)
  if(dt>limit||m*3600/dt>150)gap=true
  else distance+=m
  prev=p
 }
 if(gap||end-prev.time>limit)return {gps:null,note:'GPS 断档超过 5 分钟或存在跳点'}
 return {gps:distance}
}

export async function backtest(history,params,car,rows,draft,plan,api,signal,progress=()=>{},openCache,onJob){
 const points=new Map(rows.map(r=>[r.key,r]))
 const edges=new Map(),prepared=[]
 const days=[]
 for(const d of history){
  if(d.status)continue
  const row={day:d.day}
  days.push(row)
  const items=d.items
  if(items.length<2||!items.some(v=>v.type==='collect')){row.note='收运记录不足';continue}
  const {routes,unmatched}=replayOrders(items,draft.slots,plan)
  row.unmatched=unmatched
  row.start=items[0].end
  row.end=items.at(-1).start
  if(items.some(v=>!points.has(v.key)||!validPoint(points.get(v.key)))){
   row.roadNote='缺少点位坐标'
   prepared.push({row,paths:[]})
   continue
  }
  const paths=routes.map(route=>route.slice(1).map((v,i)=>{
   const a=points.get(route[i].key),b=points.get(v.key)
   const key=JSON.stringify([a.key,b.key])
   if(!edges.has(key))edges.set(key,[a,b])
   return [a.key,b.key]
  }))
  prepared.push({row,paths})
 }
 const matrix=await edgeCosts([...edges.values()],true,0,api,signal,
  (n,total)=>progress('道路点对 '+n+' / '+total),openCache,true,onJob)
 const tracks=new Map()
 const load=day=>{
  const {unitId,routeId}=params
  const query=new URLSearchParams({unitId,routeId,carCode:car,day})
  if(!tracks.has(day))tracks.set(day,api('/api/flow-analysis/vehicle-gps-track?'+query,{signal}))
  return tracks.get(day)
 }
 let done=0
 for(const {row,paths} of prepared){
  signal.throwIfAborted()
  const distances=paths.map(path=>path.reduce((sum,[a,b])=>sum+matrix[a]?.[b]?.meters,0))
  if(distances.length===3&&distances.every(Number.isFinite)){
   [row.actual,row.experience,row.optimized]=distances
  }else row.roadNote??='缺少百度路段'
  progress('GPS '+(++done)+' / '+prepared.length+' · '+row.day)
  try{
   const a=parkingDay(row.start),b=parkingDay(row.end)
   const samples=[...(await load(a)).points]
   if(a!==b)samples.push(...(await load(b)).points)
   Object.assign(row,trackLength(samples,row.start,row.end))
  }catch(e){
   signal.throwIfAborted()
   row.note='GPS 查询失败'
  }
 }
 return days
}

export function mileageSummary(days,date){
 const chosen=days.filter(d=>!date||d.day===date)
 const road=chosen.filter(d=>Number.isFinite(d.actual))
 const gps=chosen.filter(d=>Number.isFinite(d.gps))
 const sum=(rows,key)=>rows.length?rows.reduce((s,d)=>s+d[key],0):null
 return {gps:sum(gps,'gps'),actual:sum(road,'actual'),experience:sum(road,'experience'),
  optimized:sum(road,'optimized'),gpsDays:gps.length,roadDays:road.length,
  unmatched:road.reduce((n,r)=>n+(r.unmatched||0),0),notes:chosen.filter(d=>d.note||d.roadNote)}
}

export function pairedMileage(days){
 const paired=days.filter(d=>Number.isFinite(d.actual)&&Number.isFinite(d.optimized)&&Number.isFinite(d.gps))
 const summary=mileageSummary(paired)
 const road=days.filter(d=>Number.isFinite(d.actual)&&Number.isFinite(d.optimized))
 return {...summary,shorter:road.filter(d=>d.optimized<d.actual).length,
  longer:road.filter(d=>d.optimized>d.actual).length}
}
