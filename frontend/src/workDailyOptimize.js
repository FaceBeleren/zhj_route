import {circuitGps} from './workCircuit.js'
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
   synthetic:v.synthetic,fixed:!i||i===day.items.length-1||v.type!=='collect'}
 })
 const error=day.error||day.status||(!stops.some(p=>p.type==='collect')||stops.length<2?'收运记录不足':
  stops.some(p=>!validPoint(p))?'缺少作业位置坐标':'')
 return {day:day.day,stops,error,circuit:day.circuit}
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

// 每个区间独立复用后端插入法和精排，绝不请求矩阵外的直线替代边。
async function candidates(stops,matrix,api,signal){
 const seeds=[]
 for(const [a,b] of ranges(stops)){
  if(b-a<2)continue
  const points=stops.slice(a-1,b+1)
  if(points.length>120)throw Error('连续区间超过 118 个位置，请先核实分趟')
  const roads=points.map((p,i)=>points.map((q,j)=>{
   // 起终锚点间的常数对插入法首个候选排序没有影响。
   if(i===j||!j||i===points.length-1||(!i&&j===points.length-1))return 0
   return matrix[p.key]?.[q.key]?.meters
  }))
  if(roads.some(row=>row.some(x=>!Number.isFinite(x))))continue
  const orders=await api('/api/work-od/order-seeds',{method:'POST',signal,
   headers:{'Content-Type':'application/json'},body:JSON.stringify(roads)})
  if(!Array.isArray(orders))throw Error('未收到插入法与全排列候选，请检查后端版本')
  for(const order of orders){
   if(order.length!==points.length||order[0]!==0||order.at(-1)!==points.length-1||
    new Set(order).size!==points.length||order.some(i=>!Number.isInteger(i)||i<0||i>=points.length))throw Error('候选顺序不完整')
   seeds.push({a,b,part:order.slice(1,-1).map(i=>a-1+i)})
  }
 }
 return seeds
}
export function optimizeDay(stops,matrix,seeds=[]){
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
   // 同一位置的两次独立回访不能靠挪成连续两站来节省里程。
   if(i&&stops[order[i-1]].key===p.key&&order[i-1]!==k-1)return null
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
 let globalBest=before,winner=original
 const incomplete=parts.some(([a,b])=>{
  for(let i=a;i<b;i++){
   if(!edge[a-1][i]||!edge[i][b])return true
   for(let j=a;j<b;j++)if(i!==j&&!edge[i][j])return true
  }
  return false
 })
 // 从司机顺序和不同求解器给出的区间顺序分别出发。每个候选都要经过全天约束检查。
 const starts=new Map([[original.join(),original]])
 for(const {a,b,part} of seeds){
  const trial=original.slice()
  trial.splice(a,b-a,...part)
  starts.set(trial.join(),trial)
 }
 // 额外从满足趟内首末要求的顺序出发，避免多个约束需要同时修复时无法起步。
 const priority=i=>({first:-1,last:1}[stops[i].rule.order]||0)
 for(const seed of [...starts.values()]){
  const repaired=seed.slice()
  for(const [a,b] of parts){
   const part=seed.slice(a,b).sort((i,j)=>priority(i)-priority(j))
   repaired.splice(a,b-a,...part)
  }
  starts.set(repaired.join(),repaired)
 }
 const feasible=s=>s&&!s.issues.length&&s.wait<=before.wait&&s.clock<=before.clock
 function improve(seed){
  let order=seed
  const initial=score(seed)
  let best=feasible(initial)?initial:null
  for(let pass=0;pass<12;pass++){
   let next=order
   function test(trial){
    let length=0
    for(let k=1;k<trial.length;k++){
     const leg=edge[trial[k-1]][trial[k]]
     if(!leg)return
     length+=leg.meters
     if(best&&length>=best.total)return
    }
    const s=score(trial)
    if(!feasible(s))return
    best=s
    next=trial
   }
   for(const [a,b] of parts){
    // 两至五个连续位置作为整体搬移，保持组内走向。
    for(let n=2;n<=Math.min(5,b-a-1);n++){
     for(let i=a;i<=b-n;i++)for(let j=a;j<=b-n;j++){
      if(i===j)continue
      const group=order.slice()
      group.splice(j,0,...group.splice(i,n))
      test(group)
     }
    }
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
   if(best&&best.total<globalBest.total){globalBest=best;winner=next}
   if(next===order)break
   order=next
  }
 }
 for(const seed of starts.values())improve(seed)
 const order=winner
 const after=score(order,true)
 return {order,starts:starts.size,before:before.total,after:after.total,originalLegs:before.legs,optimizedLegs:after.legs,
  issues:after.issues,incomplete}
}

export async function compareDays(days,params,car,api,signal,progress,save,openCache,onJob){
 const pairs=dailyPairs(days)
 const matrix=await edgeCosts(pairs,true,0,api,signal,(n,total)=>progress('读取百度道路 '+n+' / '+total),openCache,true,onJob)
 const tracks=new Map()
 const load=day=>{
  const q=new URLSearchParams({day,unitId:params.unitId,routeId:params.routeId,carCode:car})
  if(!tracks.has(day))tracks.set(day,api('/api/flow-analysis/vehicle-gps-track?'+q,{signal}))
  return tracks.get(day)
 }
 let index=0
 for(const d of days){
  signal.throwIfAborted()
  progress('调序与 GPS 核对 '+(++index)+' / '+days.length+' · '+d.day)
  await new Promise(resolve=>setTimeout(resolve,0))
  signal.throwIfAborted()
  const {stops,circuit}=d
  const start=stops[0].end,end=stops.at(-1).start
  let gps
  try{
   if(circuit)gps=await circuitGps(circuit,load,api,signal,openCache)
   else{
    const pts=[]
    for(const day of new Set([parkingDay(start),parkingDay(end)]))pts.push(...(await load(day)).points)
    gps=await gpsMileage(pts,start,end,api,signal,openCache)
   }
  }catch{signal.throwIfAborted();gps={note:'GPS 查询失败'}}
  const timed=gps.gpsStart?stops.map((p,i)=>i?p:{...p,end:gps.gpsStart}):stops
  let result
  try{
   const seeds=await candidates(timed,matrix,api,signal)
   result={...optimizeDay(timed,matrix,seeds),...gps}
  }catch(e){signal.throwIfAborted();save(d,{error:e.message});continue}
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
