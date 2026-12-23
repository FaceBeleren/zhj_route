import {meters,validPoint} from './parkingOwnership.js'
import {parkingViewDay} from './parkingViews.js'

const code=p=>'W'+String(p.seq).padStart(3,'0')
export function libraryRows(library){
 return library.points.filter(p=>!['skip','none','pending'].includes(p.settings.type)).map(p=>({
   facilityId:'work:'+p.id,facilityName:p.settings.name,longitude:p.settings.longitude,latitude:p.settings.latitude,
   libraryPoint:p
 }))
}

// 逐事件判断。非收运和作业范围相交时保留原事件，人工复核。
export function classify(event,points,restored=false){
 const hits=[],black=[]
 for(const p of points){
  const s=p.settings
  if(!validPoint(s)||s.type==='none'||s.type==='pending')continue
  const skip=s.type==='skip'
  const radius=skip?Math.min(15,s.radius):Number(s.radius)
  if(Math.abs(s.latitude-event.latitude)*110000>radius)continue
  const distance=meters(event,s)
  if(distance<=radius)(skip?black:hits).push({p,distance})
 }
 hits.sort((a,b)=>a.distance-b.distance)
 black.sort((a,b)=>a.distance-b.distance)
 if(!hits.length)return black.length && !restored?{state:'skip',point:black[0].p,distance:black[0].distance}:{state:'none'}
 const pending=(!restored && black.length>0) || hits[0].p.settings.type==='unknown' || (hits.length>1 && hits[1].distance-hits[0].distance<=5)
 return {state:pending?'pending':'auto',point:hits[0].p,
  conflict:restored?undefined:black[0]?.p.settings.name,
  candidates:hits.map(({p,distance})=>({key:'facility:work:'+p.id,name:p.settings.name,distance}))}
}

function fixedGroup(id,bucket){
 const {point,events,state,conflict}=bucket
 const {longitude,latitude,name}=point.settings
 const m=events.map(e=>(e.endTime-e.startTime)/60000).sort((a,b)=>a-b)
 const totalMinutes=m.reduce((s,x)=>s+x,0),n=m.length
 const days=[...new Set(events.map(e=>e.day))].sort()
 const candidates=(state==='auto'?bucket.candidates.slice(0,1):bucket.candidates).map(c=>({...c,distance:events.reduce((s,e)=>s+e.matches.find(x=>x.key===c.key).distance,0)/n}))
 for(const e of events){e.hotspotId=id;e.hotspotVisible=true;delete e.matches}
 return {id,longitude,latitude,events,days,dayCount:days.length,count:n,totalMinutes,
  cars:[...new Set(events.map(e=>e.carCode))],averageMinutes:totalMinutes/n,
  medianMinutes:(m[(n-1)>>1]+m[n>>1])/2,maxRadiusMeters:events.reduce((max,e)=>Math.max(max,meters(e,point.settings)),0),
  libraryName:name,libraryDecision:{candidates,state,conflict,parent:state==='auto'?candidates[0].key:''}}
}

export async function matchWorkLibrary(original,library,rules,restored,api){
 const params=original.parameters
 const dates=new Set(rules.map(r=>r.date).filter(Boolean)),removed=new Set(rules.flatMap(r=>r.eventIds||[]))
 const keep=e=>!dates.has(parkingViewDay(e,params))&&!removed.has(e.eventId)
 const override=new Set(restored),buckets=new Map(),skipped=[],unmatched=[]
 let matched=0,pending=0,removedEventCount=0
 // 滚动统计期中同一事件可能离旧中心较远。以库中唯一的原始归属优先，新增事件再按半径匹配。
 const known=new Map()
 for(const p of library.points){
  if(!validPoint(p.settings)||['none','pending'].includes(p.settings.type))continue
  for(const id of p.eventIds||[])known.set(id,known.has(id)?null:p)
 }
 const primary=[]
 for(const e of original.events){
  if(!keep(e)){removedEventCount++;continue}
  const previous=known.get(e.eventId),recover=override.has(e.eventId)
  let decision
  if(previous&&!recover){
   const distance=meters(e,previous.settings)
   decision=previous.settings.type==='skip'?{state:'skip',point:previous,distance}:
    {state:'auto',point:previous,candidates:[{key:'facility:work:'+previous.id,name:previous.settings.name,distance}]}
  }else decision=classify(e,library.points,recover)
  if(decision.state==='skip'){
   skipped.push({...e,code:code(decision.point),pointName:decision.point.settings.name,distance:decision.distance})
   continue
  }
  if(decision.state==='none'){unmatched.push(e);continue}
  const auto=decision.state==='auto'
  if(auto)matched++;else pending++
  const key=auto?decision.point.id:JSON.stringify([decision.candidates.map(c=>c.key),decision.conflict])
  if(!buckets.has(key))buckets.set(key,{...decision,events:[]})
  const row={...e,matches:decision.candidates}
  primary.push(row)
  buckets.get(key).events.push(row)
 }
 let q=0
 const fixed=[...buckets.values()].map(b=>fixedGroup(b.state==='auto'?code(b.point):'Q'+(++q),b))
 const extra=unmatched.length?await api('/api/parking-analysis/replay',{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({...params,matchFirst:false,events:unmatched})}):{groups:[],events:[]}
 const expected=new Set(unmatched.map(e=>e.eventId))
 if(extra.events.length!==unmatched.length||extra.events.some(e=>!expected.delete(e.eventId)))throw Error('未匹配事件重算后与原始记录不一致')
 const groups=[...fixed,...extra.groups].sort((a,b)=>b.dayCount-a.dayCount||b.count-a.count)
 const events=[...primary,...extra.events].sort((a,b)=>a.startTime-b.startTime)
 return {...original,events,groups,excludedEvents:(original.excludedEvents||[]).filter(keep),eventCount:events.length,
   hotspotCount:groups.length,removedEventCount,library,matching:{matched,pending,skipped,restored,unmatched:unmatched.length,newGroups:extra.groups.length}}
}
