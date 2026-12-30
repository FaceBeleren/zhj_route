import {validPoint} from './parkingOwnership.js'
import {suggestion,validSchedule,weekNames} from './workSchedule.js'

// 总览只读取已生成的方案，不写回 draft。draft 参与方案签名，增加字段会使旧方案失效。
export function shortFrequency(s){
 if(!validSchedule(s))return '待定'
 const when=s.mode==='weekly'?'周'+[...s.weekdays].sort((a,b)=>(a||7)-(b||7)).map(d=>weekNames[d]).join('、'):
  s.period===1?'每天':'每'+s.period+'天'
 return when+(s.count>1?'×'+s.count:'')
}

// 保持先后不变的最长一组视为未动，其余为调序点。两点恰好对调时都算互换。
export function movedStops(a,b){
 const at=new Map(b.map((id,i)=>[id,i]))
 const seq=a.map(id=>at.get(id))
 const size=seq.map(()=>1),from=seq.map(()=>-1)
 let tail=-1
 for(let i=0;i<seq.length;i++){
  for(let j=0;j<i;j++)if(seq[j]<seq[i]&&size[j]+1>size[i]){size[i]=size[j]+1;from[i]=j}
  if(tail<0||size[i]>size[tail])tail=i
 }
 const kept=new Set()
 for(let i=tail;i>=0;i=from[i])kept.add(i)
 return a.map((id,i)=>({id,a:i+1,b:seq[i]+1}))
  .filter((x,i)=>x.a!==x.b&&(!kept.has(i)||b[i]===a[seq[i]]))
}

function summarize(days,count){
 const active=days.filter(d=>d.stops.length)
 if(!active.length)return {days:0}
 const meters=active.map(d=>d.meters)
 const trips=active.map(d=>new Set(d.stops.filter(s=>s.index<count).map(s=>s.trip)).size)
 return {days:active.length,mean:meters.reduce((a,b)=>a+b,0)/active.length,min:Math.min(...meters),max:Math.max(...meters),
  minTrips:Math.min(...trips),maxTrips:Math.max(...trips),conflicts:active.filter(d=>d.problems).length}
}

// 判断顺序与 buildDraft 的排除顺序一致，另列出其静默略过的无执行日位置。
function reasonOf(r,minDays){
 if(r.type==='unknown')return '用途待确认'
 if(!r.schedule&&!r.active)return '统计期未到访'
 if(!r.schedule&&r.active<minDays)return '到访天数不足'
 if(!validSchedule(suggestion(r)))return r.configured?.count===0?'登记停收':'频次待确认'
 if(!validPoint(r))return '缺少坐标'
 return '30 天内无执行日'
}

// 未归属和待确认的停车可能是漏掉的收运点，按原停车位置汇总，不自动当作收运。
function looseStops(work){
 const valid=new Set(work.days.filter(d=>!d.status).map(d=>d.day)),groups=new Map()
 for(const r of work.records){
  if(!['none','pending'].includes(r.state)||!valid.has(r.day))continue
  const id=r.location||r.eventId
  if(!groups.has(id))groups.set(id,[])
  groups.get(id).push(r)
 }
 return [...groups].map(([id,list])=>{
  const points=list.filter(validPoint)
  const mean=k=>points.length?points.reduce((n,p)=>n+Number(p[k]),0)/points.length:null
  return {id:'stop:'+id,name:'停车位置 '+id,longitude:mean('longitude'),latitude:mean('latitude'),located:!!points.length,
   count:list.length,active:new Set(list.map(r=>r.day)).size,reason:list.some(r=>r.state==='pending')?'归属待确认':'未归属'}
 }).sort((a,b)=>b.active-a.active||b.count-a.count)
}

// daily 来自规划频次生成的日历，main 是优化器按历史到访率选的锚点。两者独立。
export function displayKind(s){
 if(s.kind==='按需')return '按需'
 return (s.daily??s.main)?'主线':'周期'
}

// 选同一走法中最常出现的完整每日点顺序，保留实际分趟，避免拼接不同日期。
function dailySequence(days,slots,fallback){
 const orders=new Map()
 for(const day of days){
  const stops=day.stops.filter(x=>slots[x.index]&&displayKind(slots[x.index])==='主线')
  if(!stops.length)continue
  const key=JSON.stringify(stops.map(x=>[x.index,x.trip]))
  if(!orders.has(key))orders.set(key,{stops,count:0})
  orders.get(key).count++
 }
 const common=[...orders.values()].sort((a,b)=>b.count-a.count)[0]
 if(common)return common.stops.map(x=>({...slots[x.index],trip:x.trip}))
 const byId=new Map(slots.map(s=>[s.id,s]))
 return fallback.map(id=>byId.get(id)).filter(s=>s&&displayKind(s)==='主线')
}

export function overview(work,stats,draft,plan){
 const {slots}=draft,byId=new Map(slots.map(s=>[s.id,s])),rows=new Map(stats.rows.map(r=>[r.key,r]))
 const trips=[...new Set(slots.map(s=>s.trip))].sort((a,b)=>a-b)
 const days=plan.optimized.days
 const variant=(key,ids,n)=>{
  const selected=days.filter(d=>(d.variant||1)===n)
  const sequence=dailySequence(selected,slots,ids)
  return {key,...summarize(selected,slots.length),
   trips:trips.map(trip=>({trip,stops:sequence.filter(s=>s.trip===trip)}))}
 }
 const a=variant('A',plan.main,1),b=plan.branch?variant('B',plan.alternate,2):null
 const ids=v=>v.trips.find(t=>t.trip===plan.branch.trip).stops.map(s=>s.id)
 const shared=v=>ids(v).filter(id=>ids(v===a?b:a).includes(id))
 const moved=b?movedStops(shared(a),shared(b)).map(x=>({...x,name:byId.get(x.id).name,trip:plan.branch.trip})):[]
 const used=slots.map(()=>new Map())
 for(const d of days)for(const s of d.stops)if(s.index<slots.length)used[s.index].set(s.trip,(used[s.index].get(s.trip)||0)+1)
 const crossing=slots.flatMap((s,i)=>used[i].size<2?[]:[{id:s.id,name:s.name,
  trips:[...used[i]].sort((x,y)=>x[0]-y[0]).map(([trip,count])=>({trip,count}))}])
 const inserted=slots.filter(s=>displayKind(s)!=='主线').map(s=>({...s,kind:displayKind(s),label:s.kind==='按需'?'按需':shortFrequency(suggestion(rows.get(s.key))),
  executed:s.days.filter(Boolean).length}))
 const included=new Set(slots.map(s=>s.key))
 const missing=stats.rows.filter(r=>['collect','unknown'].includes(r.type)&&!included.has(r.key)).map(r=>({
  id:'missing:'+r.key,key:r.key,name:r.name,longitude:r.longitude,latitude:r.latitude,located:validPoint(r),active:r.active||0,
  reason:reasonOf(r,draft.options.minDays)}))
 return {variants:b?[a,b]:[a],moved,crossing,inserted,missing,loose:looseStops(work),idle:days.filter(d=>!d.stops.length).length}
}

export const legKey=(a,b)=>JSON.stringify([a.key,b.key])
// 主线骨架的行驶段。首趟从车队出发，其余从卸料点出发。没有主线点的趟次不连线。
export function overviewLegs(variant,draft,only){
 const legs=[]
 let last
 for(const [i,{trip,stops}] of variant.trips.entries()){
  if(!stops.length||only&&trip!==only)continue
  let from=i?draft.dump:draft.base
  for(const to of [...stops,draft.dump]){legs.push({from,to,trip});from=to}
  last=trip
 }
 if(last&&!only)legs.push({from:draft.dump,to:draft.base,trip:last})
 return legs
}


// 从逐日排程抽取实际相邻边。只在执行过的日期上连线，不把互斥位置串成一段道路。
export function routeGraph(plan,draft,variant){
 const {slots,base,dump}=draft
 const days=plan.optimized.days.filter(d=>(d.variant||1)===variant&&d.stops.length)
 const edges=new Map(),byTrip=new Map(),visits=new Map()
 for(const day of days){
  let from=base
  const trips=new Map()
  for(const {index,trip} of day.stops){
   const to=slots[index]||(index===slots.length?base:dump)
   const id=JSON.stringify([trip,from.id||from.key,to.id||to.key])
   if(!edges.has(id))edges.set(id,{from,to,trip,dates:[]})
   edges.get(id).dates.push(day.day)
   if(slots[index]){
    if(!trips.has(trip))trips.set(trip,[])
    trips.get(trip).push(to)
    if(!visits.has(to.id))visits.set(to.id,[])
    visits.get(to.id).push({day:day.day,trip})
   }
   from=to
  }
  for(const [trip,points] of trips){
   if(!byTrip.has(trip))byTrip.set(trip,[])
   byTrip.get(trip).push({day:day.day,points})
  }
 }
 const groups=[]
 for(const [trip,rows] of byTrip){
  // 只有所有执行日都经过且相对顺序一致的点可以作分支的公共边界。
  const first=rows[0].points
  const positions=rows.map(r=>new Map(r.points.map((s,i)=>[s.id,i])))
  let anchors=[]
  for(const p of first){
   if(positions.every(m=>m.has(p.id)&&(!anchors.length||m.get(p.id)>m.get(anchors.at(-1).id))))anchors.push(p)
  }
  let prev=null
  for(const next of [...anchors,null]){
   const paths=new Map()
   rows.forEach(({day,points},i)=>{
    const part=points.slice(prev?positions[i].get(prev.id)+1:0,next?positions[i].get(next.id):points.length)
    const k=JSON.stringify(part.map(p=>p.id))
    if(!paths.has(k))paths.set(k,{points:part,dates:[]})
    paths.get(k).dates.push(day)
   })
   if(paths.size>1)groups.push({trip,from:prev||(trip===1?base:dump),to:next||dump,
    paths:[...paths.values()].sort((a,b)=>b.dates.length-a.dates.length)})
   prev=next
  }
 }
 const legs=[...edges.values()].map(l=>{
  const ends=[l.from,l.to].filter(p=>p.id)
  const optional=ends.some(p=>displayKind(p)==='周期')
  const kind=ends.some(p=>p.kind==='按需')?'extra':optional?'periodic':
   l.dates.length<days.length?'skip':'main'
  return {...l,kind}
 })
 return {legs,groups,visits}
}
