// 序列是所有天共享的模板。评价时只走当天启用的点，未执行的相邻边不计成本。
const seconds=t=>{const [h,m,s=0]=t.split(':').map(Number);return h*3600+m*60+s}
export function windows(r){
 const allow=r.allowTimeBegin||r.allowTimeEnd,bar=r.barredTimeBegin&&r.barredTimeEnd
 const end=t=>seconds(t)+(t.length===5?59:0)
 const inside=(t,a,b)=>a<=b?t>=a&&t<=b:t>=a||t<=b
 const a=seconds(r.allowTimeBegin||'00:00'),b=end(r.allowTimeEnd||'23:59')
 const c=bar?seconds(r.barredTimeBegin):0,d=bar?end(r.barredTimeEnd):0
 const ok=t=>(!allow||inside(t,a,b))&&(!bar||!inside(t,c,d))
 const starts=[0,a,(d+1)%86400].filter(ok)
 return {wait:t=>ok(t)?0:starts.length?Math.min(...starts.map(x=>(86400+x-t)%86400)):-1,
   finish:r.finish?end(r.finish):null,anchor:r.allowTimeBegin?a:null}
}
function prepare(draft,matrix){
 const {slots,calendar}=draft
 const patterns=new Map()
 calendar.forEach((day,i)=>{
  const k=slots.map(p=>+p.days[i]).join('')
  if(!patterns.has(k))patterns.set(k,{i,dates:[]})
  patterns.get(k).dates.push(day)
 })
 const nodes=[...slots,draft.base,draft.dump]
 const edges=nodes.map(p=>nodes.map(q=>matrix[p.key]?.[q.key]))
 const rules=slots.map(s=>windows(s.rule))
 const base=slots.length,dump=base+1
 function evaluate(order,detail=false,waitingAt=null){
  let distance=0,issues=0,preferences=0,wait=0,drive=0
  const days=[]
  for(const {i,dates} of patterns.values()){
   const count=dates.length
   let prev=base,clock=draft.departure*60,meters=0,trip=0,rank=0,stops=[],problems=0
   function leg(to){
    const e=edges[prev][to]
    if(!e)throw Error('缺少道路距离：'+nodes[prev].name+' → '+nodes[to].name)
    clock+=e.seconds
    drive+=e.seconds*count
    meters+=e.meters
    prev=to
   }
   function unload(){
    leg(dump)
    if(detail)stops.push({index:dump,arrival:clock,trip,meters})
    clock+=nodes[dump].minutes*60
   }
   const active=order.filter(k=>slots[k].days[i])
   for(let j=0;j<active.length;j++){
    const k=active[j],s=slots[k],r=rules[k]
    const alerts=detail?[]:null
    function issue(label){problems++;if(detail)alerts.push(label)}
    if(trip!==s.trip){
     if(trip)unload()
     if(s.trip!==trip+1)issue('前序趟次无任务')
     trip=s.trip;rank=0
    }
    rank++
    leg(k)
    const waiting=r.wait(Math.floor(clock)%86400)
    if(waiting<0)issue('无可用准入时段')
    else {
     if(waiting>0)waitingAt?.add(k)
     clock+=waiting
     wait+=waiting*count
    }
    const arrival=clock
    clock+=s.minutes*60
    const last=slots[active[j+1]]?.trip!==trip
    if(s.rule.order==='first'&&rank!==1)issue('非首个收运')
    if(s.rule.order==='last'&&!last)issue('非末个收运')
    if(s.rule.order==='early')preferences+=count*(rank-1)
    if(s.rule.order==='late')preferences+=count*(active.length-j-1)
    let finish=r.finish
    if(finish!=null){
     if(finish<(r.anchor??draft.departure*60))finish+=86400
     if(clock>finish)issue('超过完成时间')
    }
    if(clock>=draft.departure*60+86400)issue('跨越下一作业日')
    if(detail)stops.push({index:k,arrival,trip,meters,waiting,alerts})
   }
   if(active.length){
    unload();leg(base)
    if(detail)stops.push({index:base,arrival:clock,trip,meters})
   }
   issues+=problems*count
   distance+=meters*count
   if(detail)for(const day of dates)days.push({day,meters,stops,problems,seconds:clock-draft.departure*60})
  }
  return {distance,issues,wait,drive,preferences,days:days.sort((a,b)=>a.day.localeCompare(b.day))}
 }
 return evaluate
}

// 同一组任务的服务时间固定。按 25 km/h 将行驶与等待的时间成本折算为米，
 // 同时保留里程成本，避免用无效绕行替代等待。硬约束优先。
const cost=s=>s.distance+(s.drive+s.wait)*25/3.6+s.preferences*30
const better=(a,b)=>a.issues!==b.issues?a.issues<b.issues:cost(a)<cost(b)-.01
function valid(order,slots){
 const seen=new Map()
 let trip=0
 for(const i of order){
  const s=slots[i]
  if(s.trip<trip||s.n<=(seen.get(s.key)||0))return false
  trip=s.trip
  seen.set(s.key,s.n)
 }
 return true
}
export function optimize(draft,matrix){
 const {slots}=draft
 const evaluate=prepare(draft,matrix)
 const original=slots.map((s,i)=>i)
 // 每天收的点先做局部搜索。低频点逐个试插后再联合交换和移动。
 function improve(seed,rounds){
  let order=seed,best=evaluate(seed)
  for(let pass=0;pass<rounds;pass++){
   let next=order
   function test(trial){
    if(!valid(trial,slots))return
    const score=evaluate(trial)
    if(better(score,best)){best=score;next=trial}
   }
   for(let i=0;i<order.length;i++)for(let j=0;j<order.length;j++){
    if(i===j||slots[order[i]].trip!==slots[order[j]].trip)continue
    const a=order.slice()
    a.splice(j,0,...a.splice(i,1))
    test(a)
    if(j>i+1){
     const b=order.slice()
     ;[b[i],b[j]]=[b[j],b[i]]
     test(b)
     if(j>i+2)test([...order.slice(0,i),...order.slice(i,j+1).reverse(),...order.slice(j+1)])
    }
   }
   // 把等待位置后的连续一段提前，等价于整段后移尚未准入的小区。
   // 两段内部顺序均不变，逐日验证所有时间窗、重复访问和趟内首末限制。
   if(evaluate(order).wait>0){
    const waitingAt=new Set()
    evaluate(order,false,waitingAt)
    for(let i=0;i<order.length;i++){
     if(!waitingAt.has(order[i]))continue
     let end=i+1
     while(end<order.length&&slots[order[end]].trip===slots[order[i]].trip)end++
     for(let mid=i+1;mid<end;mid++){
      for(let j=mid+1;j<=end;j++){
       if(mid===i+1&&j===mid+1)continue
       test([...order.slice(0,i),...order.slice(mid,j),...order.slice(i,mid),...order.slice(j)])
      }
     }
    }
   }
   if(next===order)break
   order=next
  }
  return order
 }
 let order=improve(original.filter(i=>slots[i].daily),6)
 for(const k of original.filter(i=>!slots[i].daily)){
  let best,chosen
  for(let j=0;j<=order.length;j++){
   const a=order.slice()
   a.splice(j,0,k)
   if(!valid(a,slots))continue
   const score=evaluate(a)
   if(!best||better(score,best)){best=score;chosen=a}
  }
  if(!chosen)throw Error('第 '+slots[k].trip+' 趟无法安排 '+slots[k].name)
  order=chosen
 }
 const baseline=evaluate(original,true)
 if(!better(evaluate(order),baseline))order=original
 order=improve(order,8)
 const optimized=evaluate(order,true)
 if(order.length!==original.length||new Set(order).size!==original.length)throw Error('优化前后任务不一致')
 return {original,order,baseline,optimized,version:2}
}
