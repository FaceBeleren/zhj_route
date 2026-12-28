import { parkingViewEvents, parkingEventKey } from './parkingViews.js'

export const states = {
  auto:['自动归属','#2563eb'], manual:['人工归属','#7c3aed'], pending:['待确认','#d97706'],
  none:['未归属','#dc2626'], skip:['非收运','#64748b'], mixed:['分次调整','#0891b2']
}
export const blankEdits = () => ({ points:[], moves:{}, groups:{}, singles:{} })
export function validPoint(p) {
  return !!+p.longitude && !!+p.latitude && Math.abs(p.longitude)<=180 && Math.abs(p.latitude)<=90
}
export function planParents(rows) {
  const parents = new Map()
  for (const row of rows) {
    if (row.facilityId == null) continue
    const key = 'facility:'+row.facilityId
    if (!parents.has(key)) parents.set(key,{...row,key,name:row.facilityName || '点位 '+row.facilityId})
  }
  return [...parents.values()]
}
export function meters(a,b) {
  const r = Math.PI/180
  const h = Math.sin((a.latitude-b.latitude)*r/2)**2 +
    Math.cos(a.latitude*r)*Math.cos(b.latitude*r)*Math.sin((a.longitude-b.longitude)*r/2)**2
  return 12742000*Math.asin(Math.min(1,Math.sqrt(h)))
}
export function suggest(location, parents, radius, gap) {
  const candidates = parents.filter(validPoint).map(p=>({key:p.key,name:p.name,distance:meters(location,p)}))
    .filter(p=>p.distance<=radius).sort((a,b)=>a.distance-b.distance)
  const [first,second] = candidates
  const state = !first ? 'none' : second && second.distance-first.distance<=gap ? 'pending' : 'auto'
  return {candidates,state,parent:state==='auto'?first.key:''}
}
export function center(events) {
  const average = key => events.reduce((sum,e)=>sum+Number(e[key]),0)/events.length
  return {longitude:average('longitude'),latitude:average('latitude')}
}
const signature = events => events.map(parkingEventKey).sort().join(',')
function summarize(events) {
  return {count:events.length,dayCount:new Set(events.map(e=>e.day)).size,
    minutes:events.reduce((sum,e)=>sum+(e.endTime-e.startTime)/60000,0)}
}

// P、U 编号只用于展示。人工分组以原始事件集合定位，单次调整以事件 ID 定位。
export function buildOwnership(result, target) {
  const {edits,radius,gap} = target
  const parents = [...planParents(target.rows),...edits.points].map(p=>({...p,items:[],locations:new Set()}))
  const byKey = new Map(parents.map(p=>[p.key,p]))
  const original = new Map((result.groups || []).map(g=>[g.id,g]))
  const buckets = new Map(), events = parkingViewEvents(result)
  const used = new Set(events.map(e=>e.eventId))
  for (const e of result.excludedEvents || []) {
    const id = parkingEventKey(e)
    if (!used.has(id) && edits.singles[id]) {
      events.push({...e,eventId:id,hotspotId:'补'+(events.length+1),supplement:true})
      used.add(id)
    }
  }
  for (const e of events) {
    const id = e.hotspotId || '单'+(buckets.size+1)
    if (!buckets.has(id)) buckets.set(id,[])
    buckets.get(id).push(e)
  }
  const signatures = new Map([...buckets].map(([id,rows])=>[signature(rows),id]))
  const review = []
  const moved = new Map()
  for (const [key,move] of Object.entries(edits.moves)) {
    const from=signatures.get(move.from), to=signatures.get(move.to)
    if (!from || !to || !buckets.get(from).some(e=>e.eventId===key)) review.push(key)
    else moved.set(key,to)
  }
  const regrouped = new Map()
  for (const [id,rows] of buckets) for (const e of rows) {
    const dest = moved.get(e.eventId) || id
    if (!regrouped.has(dest)) regrouped.set(dest,[])
    regrouped.get(dest).push(e)
  }
  const byEvent = new Map(), locations = [], matched = new Set()
  for (const [id,rows] of regrouped) {
    const key=signature(rows), base=signature(buckets.get(id))
    const raw=original.get(id)
    const pos=raw && key===base ? {longitude:raw.longitude,latitude:raw.latitude} : center(rows)
    const recommendation=target.libraryId
      ? raw?.libraryDecision || {state:'none',parent:'',candidates:[]}
      : suggest(pos,parents,radius,gap)
    const choice=edits.groups[key]
    if (choice) matched.add(key)
    const g={id,key,base,...pos,...summarize(rows),events:rows,recommendation,
      changed:key!==base,low:id.startsWith('U'),items:[]}
    for (const e of rows) {
      const single=edits.singles[e.eventId]
      const decision=single || choice || recommendation
      const parent=byKey.get(decision.parent)
      const missing=decision.parent && !parent
      if (missing) review.push(e.eventId)
      const item={eventId:e.eventId,location:id,day:e.day,carCode:e.carCode,
        state:missing?'pending':decision.state,parent:parent?.key || '',name:parent?.name || '',
        scope:single?'单次':choice?'整组':'自动',supplement:!!e.supplement}
      if (parent) { parent.items.push(e); parent.locations.add(id) }
      byEvent.set(e.eventId,item)
      g.items.push(item)
    }
    const first=g.items[0]
    g.state=g.items.every(i=>i.state===first.state && i.parent===first.parent)?first.state:'mixed'
    g.parent=g.items.every(i=>i.parent===first.parent)?first.parent:''
    g.color=states[g.state][1]
    locations.push(g)
  }
  for (const key of Object.keys(edits.groups)) if (!matched.has(key)) review.push(key)
  for (const key of Object.keys(edits.singles)) if (!used.has(key)) review.push(key)
  for (const p of parents) Object.assign(p,summarize(p.items))
  locations.sort((a,b)=>b.dayCount-a.dayCount || b.count-a.count)
  return {parents,locations,byEvent,byKey,review}
}

export function conclusion(model) {
  const records=[...model.byEvent.values()]
  const counts=Object.fromEntries(Object.keys(states).map(s=>[s,records.filter(i=>i.state===s).length]))
  const points=model.parents.map(({key,name,longitude,latitude,count,dayCount,minutes,locations})=>({
    key,name,longitude,latitude,count,dayCount,minutes,locations:[...locations],added:key.startsWith('new:')
  }))
  const locations=model.locations.map(({id,longitude,latitude,state,parent,recommendation,count,dayCount})=>
    ({id,longitude,latitude,state,parent,recommendation,count,dayCount}))
  return {points,locations,records,counts,review:model.review}
}

// 对全量未归属位置按停车次数筛选，保留单次人工决定。
export function unassignedForSkip(locations,edits,limit){
  if(limit!==null&&(!Number.isSafeInteger(limit)||limit<1))return []
  return locations.filter(g=>g.state==='none'&&(limit===null||g.count<limit)&&
    g.events.some(e=>!edits.singles[e.eventId]))
}

// 快捷操作只写整组决定。单次例外（包括人工补入）仍优先，恢复标黑时找回原决定。
export function adjustLocations(edits,groups,action,parent='') {
  let changed=0, protectedCount=0
  for(const g of groups){
    const exceptions=g.events.filter(e=>edits.singles[e.eventId]).length
    protectedCount+=exceptions
    if(exceptions===g.events.length)continue
    const old=edits.groups[g.key]
    if(action==='restore'){
      if(old?.state!=='skip')continue
      if(old.previous)edits.groups[g.key]=old.previous
      else delete edits.groups[g.key]
    }else if(action==='skip'){
      if(old?.state==='skip')continue
      edits.groups[g.key]={state:'skip',parent:'',previous:old || null}
    }else if(action==='manual' && parent){
      if(old?.state==='manual' && old.parent===parent)continue
      edits.groups[g.key]={state:'manual',parent}
    }else continue
    changed++
  }
  return {changed,protectedCount}
}

// 合并后中心会移动。保留目标位置的岗位，防止重新计算距离时意外换岗。
export function mergeLocations(model,edits,groups,dest){
  const target=groups.find(g=>g.id===dest)
  if(!target || groups.length<2 || groups.some(g=>g.events.some(e=>e.supplement)))return false
  if(!edits.groups[target.key] && target.recommendation.parent){
    edits.groups[target.key]={state:'manual',parent:target.recommendation.parent}
  }
  moveEvents(model,edits,groups.flatMap(g=>g.events.map(e=>e.eventId)),dest)
  return true
}

// 移动只影响方案内的空间分组。扁平化到原始成员集合，避免多次移动形成链或环。
export function moveEvents(model, edits, ids, dest) {
  const selected=new Set(ids)
  const target=model.locations.find(g=>g.id===dest)
  if (!target) return
  const carried=[]
  for (const g of model.locations) {
    const moved=g.events.filter(e=>selected.has(e.eventId))
    if (!moved.length || g===target) continue
    const remaining=g.events.filter(e=>!selected.has(e.eventId))
    for (const e of moved) {
      const from=edits.moves[e.eventId]?.from || g.base
      if (from===target.base) delete edits.moves[e.eventId]
      else edits.moves[e.eventId]={from,to:target.base}
      carried.push(e)
    }
    if (edits.groups[g.key]) {
      if (remaining.length) edits.groups[signature(remaining)]=edits.groups[g.key]
      delete edits.groups[g.key]
    }
  }
  if (carried.length && edits.groups[target.key]) {
    edits.groups[signature([...target.events,...carried])]=edits.groups[target.key]
    delete edits.groups[target.key]
  }
}
