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

export function overview(work,stats,draft,plan){
 const {slots}=draft,byId=new Map(slots.map(s=>[s.id,s])),rows=new Map(stats.rows.map(r=>[r.key,r]))
 const trips=[...new Set(slots.map(s=>s.trip))].sort((a,b)=>a-b)
 const days=plan.optimized.days
 const variant=(key,ids,n)=>({key,...summarize(days.filter(d=>(d.variant||1)===n),slots.length),
  trips:trips.map(trip=>({trip,stops:ids.map(id=>byId.get(id)).filter(s=>s?.trip===trip)}))})
 const a=variant('A',plan.main,1),b=plan.branch?variant('B',plan.alternate,2):null
 const ids=v=>v.trips.find(t=>t.trip===plan.branch.trip).stops.map(s=>s.id)
 const moved=b?movedStops(ids(a),ids(b)).map(x=>({...x,name:byId.get(x.id).name,trip:plan.branch.trip})):[]
 const used=slots.map(()=>new Map())
 for(const d of days)for(const s of d.stops)if(s.index<slots.length)used[s.index].set(s.trip,(used[s.index].get(s.trip)||0)+1)
 const crossing=slots.flatMap((s,i)=>used[i].size<2?[]:[{id:s.id,name:s.name,
  trips:[...used[i]].sort((x,y)=>x[0]-y[0]).map(([trip,count])=>({trip,count}))}])
 const inserted=slots.filter(s=>!s.main).map(s=>({...s,label:s.kind==='按需'?'按需':shortFrequency(suggestion(rows.get(s.key))),
  executed:s.days.filter(Boolean).length}))
 const included=new Set(slots.map(s=>s.key))
 const missing=stats.rows.filter(r=>['collect','unknown'].includes(r.type)&&!included.has(r.key)).map(r=>({
  id:'missing:'+r.key,name:r.name,longitude:r.longitude,latitude:r.latitude,located:validPoint(r),active:r.active||0,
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
