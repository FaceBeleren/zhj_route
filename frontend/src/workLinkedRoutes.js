import {forecast} from './workFuture.js'
import {edgeCosts} from './workRoadCosts.js'
import {legKey} from './workOverview.js'

// 每个访问编号单独统计，避免同一地点的第二次收运错误继承首次日期。
export function linkedDays(days,slots,view,ids){
 const pool=days.filter(d=>d.stops.length&&(view==='AB'||view===(d.variant===2?'B':'A')))
 const counts=new Map(),members=new Map()
 let best=-1,example
 const matches=[]
 for(const d of pool){
  const set=new Set(d.stops.map(x=>slots[x.index]?.id).filter(Boolean))
  members.set(d.day,set)
  const hits=ids.filter(id=>set.has(id)).length
  if(hits>best){best=hits;example=d}
  if(hits!==ids.length)continue
  matches.push(d)
  for(const id of set)counts.set(id,(counts.get(id)||0)+1)
 }
 const relation=id=>!counts.has(id)?'none':counts.get(id)===matches.length?'all':'some'
 return {pool,matches,members,example,relation,mean:matches.length?matches.reduce((n,x)=>n+x.meters,0)/matches.length:null}
}

export function dayLegs(day,draft){
 let from=draft.base
 return day.stops.map(({index,trip})=>{
  const to=draft.slots[index]||(index===draft.slots.length?draft.base:draft.dump)
  const l={from,to,trip}
  from=to
  return l
 })
}

// 只使用点位库父点标识关联同一小区。无父点时不靠名称猜测。
export function eligiblePoints(missing,rows){
 const byKey=new Map(rows.map(p=>[p.key,p]))
 return missing.flatMap(m=>{
  const p=byKey.get(m.key)
  if(!m.located||p?.type!=='collect')return []
  const parent=p.libraryParent||p.key
  const siblings=rows.filter(r=>r.key!==p.key&&(r.libraryParent||r.key)===parent).map(r=>r.key)
  return [{...m,siblings,rule:p.rules||{},minutes:p.minutes??p.avgStop??0,volume:p.volume,n:1,kind:'按需',frequency:'临时加收'}]
 })
}

function preferred(point,legs,draft){
 const rule=point.rule
 if(rule.tripMode==='fixed'||rule.tripMode==='prefer')return [+rule.trip]
 const siblings=new Set(point.siblings)
 const today=legs.filter(l=>siblings.has(l.to.key)).map(l=>l.trip)
 if(today.length)return [...new Set(today)]
 const weight=new Map()
 for(const s of draft.slots)if(siblings.has(s.key)){
  weight.set(s.trip,(weight.get(s.trip)||0)+s.days.filter(Boolean).length)
 }
 const peak=Math.max(...weight.values())
 return [...weight.keys()].filter(t=>weight.get(t)===peak)
}

// 同一低频点独立插入，先比较同小区趟内的所有合法空隙，均不可行时才考虑其他趟。
export function insertionGroups(point,legs,draft){
 const priority=preferred(point,legs,draft)
 const groups=[[],[]]
 for(const l of legs){
  if(!l.from.id&&!l.to.id)continue
  if(point.rule.order==='first'&&l.from.id||point.rule.order==='last'&&l.to.id)continue
  if(l.from.rule?.order==='last'||l.to.rule?.order==='first')continue
  const fallback=priority.length&&!priority.includes(l.trip)
  if(fallback&&point.rule.tripMode==='fixed')continue
  groups[fallback?1:0].push(l)
 }
 return groups
}

function simulateOrder(draft,slots,matrix,order){
 const copy={...draft,slots,options:{...draft.options,free:false}}
 const result=forecast(copy,matrix,slots.map((_,i)=>i)).solve(order,0)
 return {result,copy}
}

function bestInsertion(draft,original,point,candidates,matrix){
 const ids=original.map(s=>s.id)
 const before=simulateOrder(draft,original,matrix,ids).result
 let best
 for(const l of candidates){
  const {from,to,trip}=l
  const delta=matrix[from.key][point.key].meters+matrix[point.key][to.key].meters-matrix[from.key][to.key].meters
  if(best&&delta>best.delta)continue
  const order=ids.slice()
  order.splice(from.id?ids.indexOf(from.id)+1:original.findIndex(p=>p.trip===trip),0,point.id)
  const slots=original.concat({...point,trip})
  const {result,copy}=simulateOrder(draft,slots,matrix,order)
  if(result.issues>before.issues||result.stops.some(x=>x.index===original.length&&x.alerts.length))continue
  if(!best||delta<best.delta||result.wait<best.result.wait)best={...l,point,delta,result,copy}
 }
 return best
}

export async function roadHints(draft,day,points,api,signal,notify){
 const legs=dayLegs(day,draft)
 const original=day.stops.flatMap(x=>draft.slots[x.index]?[{...draft.slots[x.index],trip:x.trip}]:[])
 const groups=points.map(p=>insertionGroups(p,legs,draft))
 const found=new Map()
 for(let tier=0;tier<2;tier++){
  const pairs=new Map()
  const add=(a,b)=>pairs.set(legKey(a,b),[a,b])
  points.forEach((p,i)=>{
   if(found.has(p.id)||draft.options.limit&&!(p.volume>0))return
   for(const l of groups[i][tier]){add(l.from,p);add(p,l.to)}
  })
  if(!pairs.size)continue
  for(const l of legs)add(l.from,l.to)
  const matrix=await edgeCosts([...pairs.values()],true,0,api,signal,undefined,undefined,false,notify)
  signal.throwIfAborted()
  points.forEach((p,i)=>{
   if(found.has(p.id)||!groups[i][tier].length||draft.options.limit&&!(p.volume>0))return
   const h=bestInsertion(draft,original,p,groups[i][tier],matrix)
   if(h)found.set(p.id,h)
  })
 }
 return [...found.values()]
}

// 仅在副本上补站。保留所选日实际趟次及已有站点先后，按需点按可行位置插入。
export async function simulate(draft,day,selected,api,signal){
 const original=day.stops.flatMap(x=>draft.slots[x.index]?[{...draft.slots[x.index],trip:x.trip}]:[])
 const ids=original.map(p=>p.id)
 const extra=selected.filter(p=>!ids.includes(p.id))
 if(!extra.length)throw Error('当天已安排所有选中点')
 const legs=dayLegs(day,draft)
 const low=extra.filter(p=>p.kind==='按需')
 const hints=low.length?await roadHints(draft,day,low,api,signal):[]
 if(extra.length===1&&hints.length){
  const {copy,result,delta}=hints[0]
  return previewResult(day,ids,copy,result,delta)
 }
 const added=extra.map(p=>{
  if(draft.options.limit&&!(p.volume>0))throw Error(p.name+' 缺少桶容量')
  const trip=p.kind==='按需'?hints.find(h=>h.point.id===p.id)?.trip:p.trip
  if(!trip)throw Error(p.name+' 当天没有满足约束的插入位置')
  if(!original.some(q=>q.trip===trip))throw Error(p.name+' 指定的趟次当天未出车')
  if(p.n>1&&!original.concat(extra).some(q=>q.key===p.key&&q.n===p.n-1))throw Error(p.name+' 缺少前一次访问')
  return {...p,trip}
 })
 const slots=original.concat(added)
 const pairs=new Map()
 const add=(a,b)=>pairs.set(legKey(a,b),[a,b])
 for(const l of legs)add(l.from,l.to)
 for(const p of added){
  for(const q of slots)if(p.trip===q.trip&&p!==q){add(p,q);add(q,p)}
  add(p.trip===original[0].trip?draft.base:draft.dump,p)
  add(p,draft.dump)
 }
 const matrix=await edgeCosts([...pairs.values()],low.length>0||draft.options.road,draft.speed,api,signal)
 signal.throwIfAborted()
 const copy={...draft,slots,options:{...draft.options,free:false}}
 const before=legs.reduce((sum,l)=>sum+matrix[l.from.key][l.to.key].meters,0)
 const result=forecast(copy,matrix,slots.map((_,i)=>i)).solve(ids,5)
 return previewResult(day,ids,copy,result,result.meters-before)
}

function previewResult(day,ids,copy,result,delta){
 const route=dayLegs(result,copy)
 const visits=route.flatMap((l,i)=>l.to.id?[{...l.to,trip:l.trip,prev:l.from,next:route[i+1].to,
  added:!ids.includes(l.to.id),alerts:result.stops[i].alerts}]:[])
 return {route,visits,issues:result.issues,meters:result.meters,delta,day:day.day}
}
