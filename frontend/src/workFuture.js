import {stabilize} from './workStable.js'
import {windows} from './workRouteOptimize.js'
import {buildDraft} from './workRouteDraft.js'
import {makeCalendar,suggestion,validSchedule} from './workSchedule.js'
import {pairs} from './workRoadCosts.js'

export const settings={free:false,limit:false,tons:0,litersPerTon:0,branches:true,threshold:80,extra:{}}
export function futureDraft(work,stats,options){
 if(options.limit&&(!(options.tons>0)||!(options.litersPerTon>0)||!Number.isFinite(options.tons*options.litersPerTon)))throw Error('请填写核定载重和每吨折算升数')
 if(!(options.threshold>=1&&options.threshold<=100))throw Error('主线到访率须在 1% 到 100% 之间')
 if(!options.free&&(options.periodicMode||'auto')==='auto'&&((options.extraPercent??1)===''||!(Number(options.extraPercent??1)>=0&&Number(options.extraPercent??1)<=100)))throw Error('请填写 0 到 100 之间的里程增幅上限')
 const extras=options.extra||{}
 const rows=stats.rows.map(r=>{
  if(!extras[r.key]?.some(day=>day>=options.start&&Date.parse(day)-Date.parse(options.start)<30*86400000))return r
  if(validSchedule(suggestion(r))&&(r.schedule||r.active>=options.minDays)&&
     makeCalendar([r],options.start).some(d=>d.count))return r
  return {...r,adhoc:true,schedule:{mode:'interval',anchor:options.start,count:1,period:1}}
 })
 const d=buildDraft(work,{...stats,rows},options)
 const valid=new Set(work.days.filter(x=>!x.status).map(x=>x.day))
 const visits=new Map(),lookup=new Map(rows.map(r=>[r.key,r]))
 for(const v of stats.visits){
  if(!valid.has(v.day)||v.type!=='collect')continue
  if(!visits.has(v.day))visits.set(v.day,[])
  visits.get(v.day).push(v)
 }
 d.optimizedSamples=[]
 for(const [day] of visits){
  const saved=work.dayComparison?.[work.params.carCodes[0]+'|'+day]
  if(!saved?.result?.order||saved.result.issues?.length)continue
  try{
   const {stops}=JSON.parse(saved.signature),seen=new Map()
   const tasks=stops.filter(p=>p.type==='collect'),source=visits.get(day)
   if(tasks.length!==source.length||tasks.some((p,i)=>p.key!==source[i].key||p.trip!==source[i].trip))continue
   const history=stops.map(p=>{
    const n=(seen.get(p.key)||0)+1
    seen.set(p.key,n)
    return [p.key+'#'+n,p.trip]
   })
   d.optimizedSamples.push(saved.result.order.filter(i=>stops[i].type==='collect').map(i=>history[i]))
  }catch{ /* 忽略旧版不完整的顺序 */ }
 }
 d.samples=[...visits.values()].map(list=>{
  const seen=new Map()
  return list.map(v=>{
   const n=(seen.get(v.key)||0)+1
   seen.set(v.key,n)
   return [v.key+'#'+n,v.trip]
  })
 })
 for(const s of d.slots){
  const row=lookup.get(s.key)
  if(row.adhoc){
   s.days=d.calendar.map(day=>extras[s.key].includes(day))
   s.daily=false
   s.frequency='按需指定'
  }else if(s.n===1)s.days=d.calendar.map((day,i)=>s.days[i]||!!extras[s.key]?.includes(day))
  s.main=!row.adhoc&&(s.support*100>=options.threshold*valid.size)
  s.kind=s.main?'主线':row.adhoc?'按需':'周期'
 }
 d.slots=d.slots.filter(s=>s.days.some(Boolean))
 if(!d.slots.length)throw Error('所选日期没有任务')
 if(options.limit&&d.slots.some(s=>!(s.volume>0)))throw Error('缺少桶容量，无法校验载重 · '+d.slots.filter(s=>!(s.volume>0)).map(s=>s.name).join('、'))
 return d
}
export function futurePairs(draft){
 return pairs(draft.options.free?{...draft,slots:draft.slots.map(s=>({...s,trip:1}))}:draft)
}
const sum=(a,f)=>a.reduce((n,x)=>n+f(x),0)
const move=(a,i,j,n=1)=>{
 const b=a.slice()
 b.splice(j,0,...b.splice(i,n))
 return b
}
const cost=r=>r.issues*1e10+r.over*100+r.meters+r.drive*0.5+r.wait*3+r.preference
const capacity=o=>o.limit?o.tons*o.litersPerTon:Infinity

// 固定主线相对次序，用已走的主线长度、已插入点集合和末站做动态规划。
// 对大集合采用下方的联合搬移搜索，避免指数级内存增长。
function interleave(main,extra,left,right,edges,nodes){
 const n=extra.length,S=n+1,K=1<<n
 if(!n||n>12||K*S*(main.length+1)>1500000)return null
 const size=K*S*(main.length+1),dp=new Float64Array(size).fill(Infinity),parent=new Int32Array(size)
 const last=k=>k%S?extra[k%S-1]:main[Math.floor(k/S/K)-1]??left
 dp[0]=0
 let best=Infinity,tail
 for(let i=0;i<=main.length;i++)for(let mask=0;mask<K;mask++){
  const start=(i*K+mask)*S
  for(let k=start;k<start+S;k++){
   if(!Number.isFinite(dp[k]))continue
   const a=last(k)
   if(i===main.length&&mask===K-1){
    const v=dp[k]+edges[a][right]?.meters
    if(v<best){tail=k;best=v}
    continue
   }
   function add(b,to){
    if(nodes[a].key===nodes[b].key||nodes[b].rule.order==='first'&&k||
       nodes[b].rule.order==='last'&&to<size-S)return
    const v=dp[k]+edges[a][b]?.meters
    if(v<dp[to]){dp[to]=v;parent[to]=k}
   }
   if(i<main.length)add(main[i],start+K*S)
   for(let z=0;z<n;z++)if(!(mask&(1<<z)))add(extra[z],start+(1<<z)*S+z+1)
  }
 }
 if(tail==null)return null
 const a=[]
 for(let k=tail;k;k=parent[k])a.push(last(k))
 return a.reverse()
}

// 固定站之间是收运段。段尾决定趟次，卸料、加油及回场始终按原先顺序保留。
function engine(nodes,matrix,departure,options){
 const edges=nodes.map(a=>nodes.map(b=>matrix[a.key]?.[b.key]))
 const rules=nodes.map(x=>x.collect?windows(x.rule):null)
 const max=capacity(options)
 const trips=new Set(nodes.filter(p=>p.collect).map(p=>p.trip))
 const repeated=new Set(nodes.filter(x=>x.n>1).map(p=>p.key))
 function score(order,detail=false){
  let clock=departure,meters=0,drive=0,wait=0,issues=0,preference=0,over=0,load=0
  let prev=0,trip=0,rank=0
  const stops=detail?[]:null,seen=repeated.size?new Map():null
  for(let j=0;j<order.length;){
   let end=j
   while(end<order.length&&nodes[order[end]].collect)end++
   const number=nodes[order[end]]?.trip
   if(number!==trip){
    if(trips.has(trip)&&!rank)return {issues:Infinity,meters:0,drive:0,wait:0,over:0,preference:0}
    if(number>trip+1)issues++
    trip=number;rank=0;load=0
   }
   for(;j<=end;j++){
    const k=order[j],p=nodes[k],e=edges[prev][k]
    if(!e&&!detail)return {issues:Infinity,meters:0,drive:0,wait:0,over:0,preference:0}
    if(!e)throw Error('缺少道路 '+nodes[prev].name+' → '+p.name)
    meters+=e.meters;drive+=e.seconds;clock+=e.seconds
    const alerts=detail?[]:null
    function issue(msg){issues++;if(detail)alerts.push(msg)}
    let waiting=0
    if(p.collect){
     const r=p.rule,w=rules[k]
     rank++
     if(repeated.has(p.key)){
      if((seen.get(p.key)||0)>=p.n||nodes[prev].key===p.key&&!p.consecutive)issue('重复访问须分开并保持先后')
      seen.set(p.key,p.n)
     }
     if(r.tripMode==='fixed'&&+r.trip!==trip)issue('指定趟次不符')
     if(r.tripMode==='prefer'&&+r.trip!==trip)preference+=500
     if(r.order==='first'&&rank!==1)issue('非首个收运')
     if(r.order==='last'&&(j+1!==end||nodes[order[end]].more))issue('非末个收运')
     if(r.order==='early')preference+=30*(rank-1)
     if(r.order==='late')preference+=30*(end-j-1)
     waiting=w.wait(Math.floor(clock)%86400)
     if(waiting<0){issue('无可用时段');waiting=0}
     clock+=waiting;wait+=waiting
     if(w.finish!=null&&clock+p.service>w.finish+(w.finish<(w.anchor??departure)?86400:0))issue('超过最晚完成')
     if(options.limit){
      if(!(p.volume>0))issue('桶容量缺失')
      const prior=load
      load+=p.volume||0
      if(load>max){
       over+=load-Math.max(max,prior)
       if(prior<=max)issue('超过估算载重')
      }
     }
    }
    if(clock+p.service>=departure+86400)issue('跨越下一作业日')
    if(detail)stops.push({index:p.index,arrival:clock,trip,meters,waiting,alerts})
    clock+=p.service;prev=k
   }
  }
  if(trips.has(trip)&&!rank)return {issues:Infinity,meters:0,drive:0,wait:0,over:0,preference:0}
  return {meters,drive,wait,issues,over,preference,stops,seconds:clock-departure}
 }
 const original=nodes.slice(1).map((_,i)=>i+1)
 let segment=0
 for(const k of original){
  const p=nodes[k]
  p.segment=segment
  if(!p.collect){p.receives=!!nodes[k-1]?.collect;segment++}
 }
 function project(template){
  const rank=new Map(template.map((id,i)=>[id,i]))
  const a=original.slice()
  for(const [i,k] of original.entries()){
   const p=nodes[k]
   if(!p.collect||!rank.has(p.id))continue
   let j=i
   while(j>0){
    const q=nodes[a[j-1]]
    if(!q.collect||q.segment!==p.segment)break
    if(rank.has(q.id)&&rank.get(q.id)<rank.get(p.id))break
    a[j]=a[j-1];j--
   }
   a[j]=k
  }
  return a
 }
 function solve(template,passes=3){
  let order=project(template)
  const rank=new Set(template)
  const movable=k=>nodes[k].collect&&!rank.has(nodes[k].id)
  const endGroup=(a,j)=>{
   while(nodes[a[j]].collect)j++
   return nodes[a[j]]
  }
  // 先插入当天所有非主线点，再联合搬移和交换。只改任务位置，不改变固定站顺序。
  const extras=order.filter(movable)

  function allowed(p,to){
   if(!to.receives)return false
   if(!options.free||p.rule.tripMode==='fixed'||to.trip===p.trip)return p.segment===to.segment
   return true
  }
  for(const k of extras){
   order=order.filter(i=>i!==k)
   let best=Infinity,next
   for(let j=0;j<order.length;j++){
    if(!allowed(nodes[k],endGroup(order,j)))continue
    const candidate=order.slice();candidate.splice(j,0,k)
    const v=cost(score(candidate))
    if(v<best){best=v;next=candidate}
   }
   if(!next)throw Error('无法插入 '+nodes[k].name)
   order=next
  }
  let best=cost(score(order))
  {
   let first=0
   for(let j=0;j<order.length;j++){
    if(nodes[order[j]].collect)continue
    const segment=order.slice(first,j)
    const extra=segment.filter(movable)
    if(passes>1||extra.length<=8){
     const chosen=interleave(segment.filter(k=>!movable(k)),extra,order[first-1]??0,order[j],edges,nodes)
     if(chosen){
      const trial=order.slice()
      trial.splice(first,chosen.length,...chosen)
      const v=cost(score(trial))
      if(v<best){best=v;order=trial}
     }
    }
    first=j+1
   }
  }
  for(let pass=0;pass<passes;pass++){
   let next=order
   function test(a){
    const v=cost(score(a))
    if(v<best-.01){best=v;next=a}
   }
   for(let i=0;i<order.length-1;i++){
    const k=order[i],p=nodes[k]
    if(!p.collect||(!options.free&&!movable(k)))continue
    const from=endGroup(order,i)
    for(let j=0;j<order.length-1;j++){
     if(i===j)continue
     const target=endGroup(order,j>i?j+1:j)
     if(allowed(p,target)&&(movable(k)||options.free&&from.trip!==target.trip)){
      test(move(order,i,j))
     }
     if(j>i&&movable(k)&&movable(order[j])&&allowed(p,endGroup(order,j))&&allowed(nodes[order[j]],from)){
      const a=order.slice();[a[i],a[j]]=[a[j],a[i]];test(a)
     }
    }
   }
   if(next===order)break
   order=next
  }
  const result=score(order,true)
  if(order.length!==original.length||new Set(order).size!==original.length)throw Error('任务数量不一致')
  return result
 }
 return {solve}
}

export function forecast(d,matrix,active){
 const nodes=[{...d.base,index:d.slots.length,service:0}]
 const trips=[...new Set(active.map(i=>d.slots[i].trip))]
 for(const trip of trips){
  for(const index of active){
   const p=d.slots[index]
   if(p.trip===trip)nodes.push({...p,index,collect:true,service:p.minutes*60})
  }
  nodes.push({...d.dump,index:d.slots.length+1,trip,service:d.dump.minutes*60})
 }
 if(trips.length)nodes.push({...nodes[0],trip:trips.at(-1)})
 return engine(nodes,matrix,d.departure*60,d.options)
}

// 根据真实到访的先后生成候选。缺席的主线点沿用原位置，不用偶发缺站制造新分支。
function candidates(d,matrix,trip,main){
 const counts=new Map()
 function add(order){
  const key=JSON.stringify(order)
  if(!counts.has(key))counts.set(key,{order,n:0})
  counts.get(key).n++
 }
 const index=new Map(main.map(i=>[d.slots[i].id,i]))
 const priority=i=>({first:-1,last:1}[d.slots[i].rule.order]||0)
 const sorted=a=>a.sort((a,b)=>priority(a)-priority(b))
 for(const visits of [...d.samples,...d.optimizedSamples]){
  const seq=visits.filter(([id,t])=>t===trip&&index.has(id)).map(([id])=>index.get(id))
  if(seq.length<main.length*.6)continue
  const seen=new Set(seq)
  let k=0
  add(sorted(main.map(i=>seen.has(i)?seq[k++]:i)))
 }
 const common=[...counts.values()].sort((a,b)=>b.n-a.n).slice(0,10).map(x=>x.order)
 const seed=sorted(main.slice())
 const masks=new Map()
 for(let i=0;i<d.calendar.length;i++){
  const mask=main.filter(k=>d.slots[k].days[i]).join(',')
  if(!masks.has(mask))masks.set(mask,{i,n:0})
  masks.get(mask).n++
 }
 const from=trip===1?d.base:d.dump
 function value(order){
  let total=0
  for(const {i,n} of masks.values()){
   let prev=from
   for(const k of order){
    const p=d.slots[k]
    if(!p.days[i])continue
    total+=matrix[prev.key][p.key].meters*n
    prev=p
   }
   if(prev!==from)total+=matrix[prev.key][d.dump.key].meters*n
  }
  return total
 }
 let current=seed,best=value(seed)
 for(let pass=0;pass<5;pass++){
  let next=current
  for(let i=0;i<main.length;i++)for(let j=0;j<main.length;j++){
   if(i===j||priority(current[i])!==priority(current[j]))continue
   const a=move(current,i,j),v=value(a)
   if(v<best){best=v;next=a}
  }
  if(next===current)break
  current=next
 }
 return [...new Map([seed,current,...common].map(a=>[a.join(),a.map(i=>d.slots[i].id)])).values()]
}

const aggregate=days=>({days,distance:sum(days,x=>x.meters),issues:sum(days,x=>x.issues),
 wait:sum(days,x=>x.wait),drive:sum(days,x=>x.drive)})
export function optimizeFuture(d,matrix,progress=()=>{}){
 const {slots,calendar}=d
 const patterns=new Map()
 const dates=calendar.map((day,i)=>{
  const active=slots.map((p,k)=>p.days[i]?k:-1).filter(k=>k>=0)
  const key=active.join(',')
  if(!patterns.has(key))patterns.set(key,{active,engine:forecast(d,matrix,active),cache:new Map()})
  return patterns.get(key)
 })
 const groups=[...new Set(slots.map(p=>p.trip))].map(trip=>{
  const main=slots.map((s,i)=>s.main&&s.trip===trip?i:-1).filter(i=>i>=0)
  return {trip,choices:candidates(d,matrix,trip,main)}
 })
 const template=groups.map(x=>x.choices[0])
 function measure(pattern,orders){
  const key=JSON.stringify(orders)
  if(!pattern.cache.has(key))pattern.cache.set(key,pattern.engine.solve(orders.flat(),1))
  return pattern.cache.get(key)
 }
 function trial(t,choice){
  const orders=template.slice();orders[t]=choice
  return dates.map(p=>measure(p,orders))
 }
 // 每趟先找一条可复用的主线，最多再选一个有历史支持的条件，控制司机记忆负担。
 for(const [t,g] of groups.entries()){
  progress('比较第 '+g.trip+' 趟的 '+g.choices.length+' 种主线')
  let best=Infinity
  for(const choice of g.choices){
   const v=sum(trial(t,choice),cost)
   if(v<best){best=v;template[t]=choice}
  }
 }
 const common=dates.map(p=>measure(p,template))
 let branch=null
 if(d.options.branches)for(const [t,g] of groups.entries()){
  const triggers=slots.filter(s=>s.trip===g.trip&&!s.main&&s.kind!=='按需'&&s.n===1).filter(s=>{
   const n=d.samples.filter(a=>a.some(([id,trip])=>id===s.id&&trip===g.trip)).length
   const days=s.days.filter(Boolean).length
   return Math.min(n,d.samples.length-n,days,calendar.length-days)>=5
  })
  if(!triggers.length)continue
  for(const choice of g.choices){
   if(choice===template[t])continue
   const alt=trial(t,choice)
   for(const s of triggers)for(const inverted of [false,true]){
    const subset=alt.map((x,i)=>s.days[i]!==inverted?i:-1).filter(i=>i>=0)
    if(subset.some(i=>alt[i].issues>common[i].issues))continue
    const gain=sum(subset,i=>common[i].meters-alt[i].meters)
    const benefit=sum(subset,i=>cost(common[i])-cost(alt[i]))
    if(gain>=100*subset.length&&benefit>(branch?.benefit||0)){
     branch={trip:g.trip,trigger:s.id,name:s.name,choice,benefit,gain,inverted,count:subset.length}
    }
   }
  }
 }
 const main=template.flat(),alternate=branch?template.map((a,i)=>groups[i].trip===branch.trip?branch.choice:a).flat():null
 const detailed=new Map()
 let done=0
 for(const p of patterns.values()){
  progress('安排周期与临时任务 '+(++done)+' / '+patterns.size)
  const a=p.engine.solve(main,5)
  const b=branch&&p.active.some(k=>slots[k].id===branch.trigger)!==branch.inverted?p.engine.solve(alternate,5):a
  detailed.set(p,{a,b})
 }
 if(branch){
  const gain=sum(dates,p=>detailed.get(p).a.meters-detailed.get(p).b.meters)
  if(gain<100*branch.count||dates.some(p=>detailed.get(p).b.issues>detailed.get(p).a.issues)||
     sum(dates,p=>cost(detailed.get(p).a)-cost(detailed.get(p).b))<=0)branch=null
  else branch.gain=gain
 }
 const optimized=aggregate(dates.map((p,i)=>{
  const variant=branch&&p.active.some(k=>slots[k].id===branch.trigger)!==branch.inverted?2:1
  const r=detailed.get(p)[variant===2?'b':'a']
  return {...r,day:calendar[i],variant,problems:r.issues}
 }))
 return stabilize(d,{version:3,main,alternate:branch?alternate:null,branch,
  order:main.map(id=>slots.findIndex(s=>s.id===id)),optimized},dates,cost,aggregate,progress)
}

export function applyFuture(stops,d,plan,matrix,start){
 const seen=new Map()
 const nodes=stops.map((p,index)=>{
  const n=(seen.get(p.key)||0)+1
  if(p.type==='collect')seen.set(p.key,n)
  const id=p.key+'#'+n
  return {...p,index,n,id,collect:p.type==='collect',service:index?(p.end-p.start)/1000:0,
   consecutive:stops[index-1]?.key===p.key,more:stops.slice(index+1).some(q=>q.trip===p.trip&&q.type==='collect')}
 })
 const variant=plan.branch&&nodes.some(p=>p.collect&&p.id===plan.branch.trigger&&p.trip===plan.branch.trip)!==plan.branch.inverted?2:1
 const active=new Set(nodes.filter(p=>p.collect).map(p=>p.id+'@'+p.trip))
 const ids=(variant===2?(plan.stable?.b||plan.alternate):(plan.stable?.a||plan.main)).filter(id=>active.has(id+'@'+d.slots.find(s=>s.id===id).trip))
 const allowed=new Set(d.slots.map(s=>s.id))
 const clock=Math.floor(((start??nodes[0].end)/1000+28800)%86400)
 const e=engine(nodes,matrix,clock,d.options)
 const r=e.solve(ids,5)
 return {optimized:r.meters,variant,reasons:r.stops.flatMap(x=>x.alerts.map(y=>stops[x.index].name+' · '+y)),issues:r.issues,sequence:r.stops.map(x=>x.index),
  unmatched:nodes.filter(p=>p.collect&&!allowed.has(p.id)).length}
}
