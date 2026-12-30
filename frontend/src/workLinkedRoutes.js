import {meters} from './parkingOwnership.js'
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

// 灰线仅提示一个插入位置，锚点取自同一作业日，不串接未确认的停车。
export function hint(point,legs){
 let best
 for(const l of legs){
  if(!l.from.id&&!l.to.id)continue
  if(point.rule.tripMode==='fixed'&&Number(point.rule.trip)!==l.trip)continue
  if(point.rule.order==='first'&&l.from.id||point.rule.order==='last'&&l.to.id)continue
  const delta=meters(l.from,point)+meters(point,l.to)-meters(l.from,l.to)
  if(!best||delta<best.delta)best={...l,point,delta}
 }
 return best
}

export function eligiblePoints(missing,rows){
 const byKey=new Map(rows.map(p=>[p.key,p]))
 return missing.flatMap(m=>{
  const p=byKey.get(m.key)
  if(!m.located||p?.type!=='collect')return []
  return [{...m,rule:p.rules||{},minutes:p.minutes??p.avgStop??0,volume:p.volume,n:1,kind:'按需',frequency:'临时加收'}]
 })
}

// 仅在副本上补站。保留所选日实际趟次及已有站点先后，按需点按可行位置插入。
export async function simulate(draft,day,selected,api,signal){
 const original=day.stops.flatMap(x=>draft.slots[x.index]?[{...draft.slots[x.index],trip:x.trip}]:[])
 const ids=original.map(p=>p.id)
 const extra=selected.filter(p=>!ids.includes(p.id))
 if(!extra.length)throw Error('当天已安排所有选中点')
 const legs=dayLegs(day,draft)
 const added=extra.map(p=>{
  if(draft.options.limit&&!(p.volume>0))throw Error(p.name+' 缺少桶容量')
  const guess=hint(p,legs)
  if(!guess)throw Error(p.name+' 在当天没有可用趟次')
  const trip=p.kind==='按需'?guess.trip:p.trip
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
 const matrix=await edgeCosts([...pairs.values()],draft.options.road,draft.speed,api,signal)
 signal.throwIfAborted()
 const copy={...draft,slots,options:{...draft.options,free:false}}
 const before=legs.reduce((sum,l)=>sum+matrix[l.from.key][l.to.key].meters,0)
 const result=forecast(copy,matrix,slots.map((_,i)=>i)).solve(ids,5)
 const route=dayLegs(result,copy)
 const visits=route.flatMap((l,i)=>l.to.id?[{...l.to,trip:l.trip,prev:l.from,next:route[i+1].to,
  added:!ids.includes(l.to.id),alerts:result.stops[i].alerts}]:[])
 return {route,visits,issues:result.issues,meters:result.meters,delta:result.meters-before,day:day.day}
}
