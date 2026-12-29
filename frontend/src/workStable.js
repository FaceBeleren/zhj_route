// 只比较同天出现的站点。相互错开的站没有先后证据，不能把缺席当成反转。
function consensus(rows,main){
 const out=main.slice()
 const positions=rows.map(row=>new Map(row.map((k,i)=>[k,i])))
 for(const row of rows.slice().sort((a,b)=>b.length-a.length)){
  for(const k of row){
   if(out.includes(k))continue
   const votes=out.map(other=>{
    let n=0
    for(const pos of positions)if(pos.has(k)&&pos.has(other))n+=pos.get(k)<pos.get(other)?1:-1
    return n
   })
   let penalty=0,best=0,index=0
   for(let i=0;i<votes.length;i++){
    penalty+=votes[i]
    if(penalty<best){best=penalty;index=i+1}
   }
   out.splice(index,0,k)
  }
 }
 return out
}

export function stability(days,slots,branch){
 const seen=new Map(),reversed=new Set()
 for(const day of days){
  const visits=day.stops.filter(x=>slots[x.index]&&slots[x.index].kind!=='按需')
  for(let i=0;i<visits.length;i++)for(let j=i+1;j<visits.length;j++){
   const {index:a,trip}=visits[i],{index:b}=visits[j]
   if(trip!==visits[j].trip)continue
   const key=[trip,trip===branch?.trip?day.variant:0,Math.min(a,b),Math.max(a,b)].join('/')
   if(seen.has(key)&&seen.get(key)!==a)reversed.add(key)
   seen.set(key,a)
  }
 }
 return reversed.size
}

export function stabilize(d,plan,dates,cost,aggregate,progress){
 const {slots,options}=d
 if(options.free)return plan
 const dynamic=plan.optimized,days=dynamic.days
 const mode=options.periodicMode||'auto',limit=Number(options.extraPercent??1)
 const groups=[]
 for(const trip of new Set(slots.map(s=>s.trip))){
  for(const variant of trip===plan.branch?.trip?[1,2]:[0]){
   const rows=days.filter(day=>!variant||day.variant===variant).map(day=>day.stops
    .filter(x=>x.trip===trip&&slots[x.index]&&slots[x.index].kind!=='按需').map(x=>x.index))
   const main=(variant===2?plan.alternate:plan.main).map(id=>slots.findIndex(s=>s.id===id))
    .filter(k=>slots[k].trip===trip&&rows.some(row=>row.includes(k)))
   groups.push({trip,variant,order:consensus(rows,main)})
  }
 }
 const sequence=v=>groups.filter(g=>!g.variant||g.variant===v).flatMap(g=>g.order).map(k=>slots[k].id)
 const unique=new Map()
 dates.forEach((pattern,i)=>{
  if(!unique.has(pattern))unique.set(pattern,{pattern,i,count:0,cache:new Map()})
  unique.get(pattern).count++
 })
 // 每次只对真实共现的任务计算道路代价，不索取互斥点之间的 OD。
 function evaluate(){
  const orders=[null,sequence(1),sequence(2)]
  let total=0
  for(const {pattern,i,count,cache} of unique.values()){
   const order=orders[days[i].variant],key=JSON.stringify(order.filter(id=>pattern.members.has(id)))
   if(!cache.has(key))cache.set(key,cost(pattern.engine.solve(order,0)))
   total+=cache.get(key)*count
  }
  return total
 }
 for(const {pattern} of unique.values())pattern.members=new Set(pattern.active.map(k=>slots[k].id))
 let best=evaluate()
 for(const g of groups){
  progress('固定第 '+g.trip+' 趟周期站顺序')
  const {order}=g
  for(let pass=0;pass<6;pass++){
   let picked=order
   for(let i=0;i<order.length;i++){
    if(slots[order[i]].main)continue
    for(let j=0;j<order.length;j++){
     if(i===j)continue
     const trial=order.slice()
     trial.splice(j,0,...trial.splice(i,1))
     g.order=trial
     const value=evaluate()
     if(value<best-.01){best=value;picked=trial}
    }
   }
   g.order=order
   if(picked===order)break
   order.splice(0,order.length,...picked)
  }
 }
 const a=sequence(1),b=plan.branch?sequence(2):null
 const fixed=aggregate(dates.map((p,i)=>{
  const variant=days[i].variant
  const r=p.engine.solve(variant===2?b:a,5)
  return {...r,day:days[i].day,variant,problems:r.issues}
 }))
 const additional=fixed.distance-dynamic.distance
 const conflict=fixed.days.some((x,i)=>x.issues>days[i].issues)
 const tooFar=additional>dynamic.distance*limit/100+.01
 const use=mode==='fixed'||mode==='auto'&&!conflict&&!tooFar
 const summary=r=>({distance:r.distance,wait:r.wait,issues:r.issues,reversed:stability(r.days,slots,plan.branch)})
 const comparison={fixed:summary(fixed),dynamic:summary(dynamic),additional,limit,mode,use,conflict,tooFar,
  changed:fixed.days.filter((day,i)=>day.stops.some((s,j)=>s.index!==days[i].stops[j].index)).length}
 return {...plan,comparison,stable:use?{a,b}:null,optimized:use?fixed:dynamic}
}
