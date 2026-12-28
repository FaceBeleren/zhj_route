import {validPoint} from './parkingOwnership.js'
import {windows} from './workRouteOptimize.js'
import {edgeCosts} from './workRoadCosts.js'
import {gpsMileage,gpsSummary} from './workGpsMileage.js'
import {parkingDay} from './parkingTimeline.js'

export function dayInput(day,rows){
 const points=new Map(rows.map(p=>[p.key,p]))
 const stops=day.items.map((v,i)=>{
  const p=points.get(v.key)
  return {key:v.key,name:v.name,type:v.type,trip:v.trip,rank:v.rank,size:v.size,
   longitude:p?.longitude,latitude:p?.latitude,rule:p?.rules||{},start:v.start,end:v.end,
   fixed:!i||i===day.items.length-1||v.type!=='collect'}
 })
 const error=day.status||(!stops.some(p=>p.type==='collect')||stops.length<2?'收运记录不足':
  stops.some(p=>!validPoint(p))?'缺少作业位置坐标':'')
 return {day:day.day,stops,error}
}

// 每个连续收运区间两端是固定访问。不同趟、卸料和辅助停靠都不能跨过。
function ranges(stops){
 const result=[]
 for(let i=0;i<stops.length;){
  if(stops[i].fixed){i++;continue}
  let end=i+1
  while(end<stops.length&&!stops[end].fixed&&stops[i].trip===stops[end].trip)end++
  result.push([i,end])
  i=end
 }
 return result
}
export function dailyPairs(days){
 const edges=new Map()
 for(const {stops,error} of days){
  if(error)continue
  const choices=stops.map(p=>[p])
  for(const [a,b] of ranges(stops))choices.fill(stops.slice(a,b),a,b)
  for(let i=1;i<choices.length;i++){
   if(i>1&&choices[i]===choices[i-1]&&choices[i]===choices[i-2])continue
   for(const a of choices[i-1])for(const b of choices[i]){
    if(a!==b)edges.set(JSON.stringify([a.key,b.key]),[a,b])
   }
  }
 }
 return [...edges.values()]
}

export function optimizeDay(stops,matrix){
 const original=stops.map((_,i)=>i)
 const edge=stops.map(a=>stops.map(b=>matrix[a.key]?.[b.key]))
 const rules=stops.map(p=>windows(p.rule))
 const base=Date.parse(parkingDay(stops[0].end)+'T00:00:00+08:00')
 const parts=ranges(stops)
 const previous=new Map()
 const earlier=stops.map((p,i)=>{
  const last=previous.get(p.key)
  previous.set(p.key,i)
  return last
 })
 function score(order,detail=false){
  let total=0,clock=(stops[0].end-base)/1000,wait=0
  const legs=[],issues=[],seen=new Set()
  for(let i=0;i<order.length;i++){
   const k=order[i],p=stops[k],rule=p.rule
   if(earlier[k]!=null&&!seen.has(earlier[k]))return null
   seen.add(k)
   if(i){
    const e=edge[order[i-1]][k]
    if(!e)return null
    total+=e.meters
    clock+=e.seconds
    if(detail)legs.push(e.meters)
   }
   if(p.type==='collect'){
    const rank=stops[i].rank
    if(rule.tripMode==='fixed'&&+rule.trip!==p.trip)issues.push(p.name+' 指定趟次')
    if(rule.order==='first'&&rank!==1||rule.order==='last'&&rank!==p.size)issues.push(p.name+' 趟内顺序')
    if(i){
     const pause=rules[k].wait(Math.floor(clock)%86400)
     if(pause<0)issues.push(p.name+' 准入时间')
     else {clock+=pause;wait+=pause}
    }
   }
   if(i)clock+=(p.end-p.start)/1000
   if(p.type==='collect'&&rules[k].finish!=null){
    let deadline=rules[k].finish
    if(deadline<(rules[k].anchor??(stops[0].end-base)/1000))deadline+=86400
    if(clock>deadline)issues.push(p.name+' 完成时间')
   }
  }
  return {total,legs,issues,wait,clock}
 }
 const before=score(original,true)
 if(!before)throw Error('实际路线缺少百度道路数据')
 let best=before,order=original
 const incomplete=parts.some(([a,b])=>{
  for(let i=a;i<b;i++){
   if(!edge[a-1][i]||!edge[i][b])return true
   for(let j=a;j<b;j++)if(i!==j&&!edge[i][j])return true
  }
  return false
 })
 for(let pass=0;pass<10;pass++){
  let next=order
  function test(trial){
   const s=score(trial)
   if(!s||s.issues.length||s.total>=best.total||s.wait>before.wait||s.clock>before.clock)return
   best=s
   next=trial
  }
  for(const [a,b] of parts){
   for(let i=a;i<b;i++)for(let j=a;j<b;j++){
    if(i===j)continue
    const shifted=order.slice()
    shifted.splice(j,0,...shifted.splice(i,1))
    test(shifted)
    if(j>i+1){
     const swap=order.slice()
     ;[swap[i],swap[j]]=[swap[j],swap[i]]
     test(swap)
     if(j>i+2)test([...order.slice(0,i),...order.slice(i,j+1).reverse(),...order.slice(j+1)])
    }
   }
  }
  if(next===order)break
  order=next
 }
 const after=score(order,true)
 return {order,before:before.total,after:after.total,originalLegs:before.legs,optimizedLegs:after.legs,
  issues:after.issues,incomplete}
}

export async function compareDays(days,params,car,api,signal,progress,save,openCache,onJob){
 const pairs=dailyPairs(days)
 const matrix=await edgeCosts(pairs,true,0,api,signal,(n,total)=>progress('读取百度道路 '+n+' / '+total),openCache,true,onJob)
 let index=0
 for(const d of days){
  signal.throwIfAborted()
  progress('调序与 GPS 核对 '+(++index)+' / '+days.length+' · '+d.day)
  await new Promise(resolve=>setTimeout(resolve,0))
  signal.throwIfAborted()
  let result
  try{result=optimizeDay(d.stops,matrix)}
  catch(e){save(d,{error:e.message});continue}
  const start=d.stops[0].end,end=d.stops.at(-1).start
  try{
   const points=[]
   for(const day of new Set([parkingDay(start),parkingDay(end)])){
    const q=new URLSearchParams({day,unitId:params.unitId,routeId:params.routeId,carCode:car})
    const data=await api('/api/flow-analysis/vehicle-gps-track?'+q,{signal})
    points.push(...data.points)
   }
   Object.assign(result,await gpsMileage(points,start,end,api,signal,openCache))
  }catch{result.note='GPS 查询失败'}
  signal.throwIfAborted()
  save(d,result)
 }
}

export function dailySummary(days){
 const results=days.map(d=>d.result).filter(r=>Number.isFinite(r?.before)&&Number.isFinite(r?.after))
 const gps=results.filter(r=>Number.isFinite(r.gps))
 const sum=(list,key)=>list.length?list.reduce((s,r)=>s+r[key],0):null
 const before=sum(results,'before'),after=sum(results,'after')
 return {...gpsSummary(gps),before,after,saving:results.length?before-after:null,gps:sum(gps,'gps'),gpsDays:gps.length,
  count:results.length,improved:results.filter(r=>r.after<r.before).length}
}
