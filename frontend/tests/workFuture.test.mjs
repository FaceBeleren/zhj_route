import test from 'node:test'
import assert from 'node:assert/strict'
import {futureDraft,settings,optimizeFuture,futurePairs,applyFuture} from '../src/workFuture.js'
import {stabilize} from '../src/workStable.js'
import {defaults} from '../src/workRouteDraft.js'
import {shiftDate} from '../src/workSchedule.js'
import {futureReplay} from '../src/workFutureReplay.js'
import {dayInput} from '../src/workDailyOptimize.js'

function sample(){
 const days=Array.from({length:30},(_,i)=>({day:shiftDate('2026-11-01',i)}))
 const work={params:{carCodes:['car'],endDate:days.at(-1).day},days,records:[]}
 const rows=['base','disposal','a','b','c','x','y'].map((key,i)=>({
  key,name:key,longitude:118+i/100,latitude:36,type:i<2?key:'collect',minutes:1,volume:100,
  counts:{},active:i===5?15:i===6?1:30,
  schedule:i===6?null:{mode:'interval',period:i===5?2:1,count:1,anchor:'2026-12-01'},
  rules:key==='a'?{tripMode:'fixed',trip:1,order:'first'}:{}
 }))
 const visits=days.flatMap(({day},i)=>(i%2?['a','b','c']:['a','x','c','b']).map((key,k)=>({
  type:'collect',key,trip:1,day,start:Date.parse(day)+k*60000,rank:k+1,size:i%2?3:4,tripKnown:true
 })))
 const stats={visits,rows}
 const options={...defaults(work,stats),...settings}
 const matrix={}
 for(const a of rows){
  matrix[a.key]={}
  for(const b of rows)matrix[a.key][b.key]={meters:1000,seconds:30}
 }
 function cheap(a,b){matrix[a][b]={meters:10,seconds:10}}
 for(const [a,b] of ['ab','bc','ax','xc','cb'])cheap(a,b)
 return {work,stats,options,matrix}
}
test('自动识别与低频任务相关的两种顺序，保留同一批任务并遵守首站',()=>{
 const {work,stats,options,matrix}=sample()
 const draft=futureDraft(work,stats,options)
 const plan=optimizeFuture(draft,matrix)
 assert.ok(!('baseline' in plan)&&!('original' in plan))
 assert.equal(plan.branch.name,'x')
 assert.equal(plan.branch.count,15)
 assert.equal(plan.optimized.issues,0)
 for(const [i,d] of plan.optimized.days.entries()){
  assert.equal(d.stops.map(x=>draft.slots[x.index]?.key||'').join(''),i%2?'abc':'axcb')
  assert.deepEqual(d.stops.slice(-2).map(x=>x.index),[5,4])
 }
 options.branches=false
 assert.equal(optimizeFuture(futureDraft(work,stats,options),matrix).branch,null)
})
test('待定低频位置只在手工选中的日期加入，不改原始登记',()=>{
 const {work,stats,options,matrix}=sample()
 options.extra={y:['2026-12-03']}
 const d=futureDraft(work,stats,options)
 const p=optimizeFuture(d,matrix)
 assert.deepEqual(p.optimized.days.filter(day=>day.stops.some(x=>d.slots[x.index]?.key==='y')).map(x=>x.day),options.extra.y)
 assert.equal(stats.rows.at(-1).schedule,null)
 assert.equal(d.slots.find(x=>x.key==='y').kind,'按需')
})
test('跨趟调度保留指定首收与末次卸料，容量不足不冒充可执行',()=>{
 const {work,stats,options,matrix}=sample()
 stats.rows[3].rules={tripMode:'fixed',trip:2,order:'first'}
 stats.rows[2].volume=170
 Object.assign(options,{limit:true,tons:1,litersPerTon:225})
 const fixed=futureDraft(work,stats,options)
 assert.ok(optimizeFuture(fixed,matrix).optimized.issues)
 options.free=true
 const d=futureDraft(work,stats,options)
 assert.ok(futurePairs(d).some(([a,b])=>a.key==='a'&&b.key==='b'))
 const p=optimizeFuture(d,matrix)
 for(const day of p.optimized.days){
  const active=day.stops.filter(x=>x.index<d.slots.length)
  assert.equal(d.slots[active[0].index].key,'a')
  assert.equal(d.slots[active.find(x=>x.trip===2).index].key,'b')
  assert.deepEqual(day.stops.slice(-2).map(x=>x.index),[5,4])
 }
 assert.equal(p.optimized.days[1].issues,0)
 assert.ok(p.optimized.days[0].issues)
 stats.rows[3].volume=null
 assert.throws(()=>futureDraft(work,stats,options),/缺少桶容量/)
})
test('历史回放保留额外任务、辅助站和同趟访问，优先复用同签名结果',async()=>{
 const {work,stats,options,matrix}=sample()
 const d=futureDraft(work,stats,options),p=optimizeFuture(d,matrix)
 const day='2026-11-01'
 const items=['base','a','y','b','c','disposal','base'].map((key,i)=>({
  key,name:key,type:stats.rows.find(r=>r.key===key).type,trip:1,start:Date.parse(day)+i*60000,end:Date.parse(day)+i*60000
 }))
 const input=dayInput({day,items},stats.rows)
 const result=applyFuture(input.stops,d,p,matrix)
 assert.equal(result.unmatched,1)
 assert.equal(result.sequence[0],1)
 assert.deepEqual(result.sequence.slice(-2),[5,6])
 work.dayComparison={['car|'+day]:{signature:JSON.stringify(input),result:{order:[0,1,2,3,4,5,6],before:600,after:600,gps:620}}}
 const api=async(path,opts)=>{
  assert.match(path,/cached/)
  return JSON.parse(opts.body).map(()=>({meters:100,seconds:10}))
 }
 const [row]=await futureReplay([{day,items}],work,'car',stats.rows,d,p,api,new AbortController().signal,()=>{},()=>{})
 assert.deepEqual([row.gps,row.actual,row.daily,row.optimized],[620,600,600,600])
})
test('历史第二趟出现第一趟主线点，仍先到达指定首收位置',()=>{
 const {work,stats,options,matrix}=sample()
 stats.rows[3].rules={tripMode:'fixed',trip:2,order:'first'}
 const d=futureDraft(work,stats,options),plan=optimizeFuture(d,matrix)
 const stops=['base','a','disposal','c','b','disposal','base'].map((key,i)=>{
  const row=stats.rows.find(r=>r.key===key)
  return {key,name:key,type:row.type,rule:row.rules,trip:i>2?2:1,start:i*60000,end:i*60000}
 })
 const replay=applyFuture(stops,d,plan,matrix)
 assert.deepEqual(replay.sequence,[1,2,4,3,5,6])
 assert.equal(replay.issues,0)
})
test('非执行日不生成空车卸料，换到下个周期不重放旧临时任务',()=>{
 const {work,stats,options,matrix}=sample()
 for(const r of stats.rows)if(r.schedule)r.schedule.period=2
 options.extra={y:['2026-11-03']}
 const d=futureDraft(work,stats,options),p=optimizeFuture(d,matrix)
 assert.ok(d.slots.every(x=>x.key!=='y'))
 assert.deepEqual(p.optimized.days[1].stops,[])
 assert.equal(p.optimized.days[1].meters,0)
})

test('固定周期点分走法投影，跳过缺席站，按需点仍可移动',()=>{
 const {work,stats,options,matrix}=sample()
 options.extra={y:['2026-12-03']}
 const d=futureDraft(work,stats,options),p=optimizeFuture(d,matrix)
 assert.ok(p.stable)
 assert.equal(p.stable.b.includes('x#1'),!p.branch.inverted)
 assert.equal(p.stable.a.includes('x#1'),p.branch.inverted)
 assert.ok(![...p.stable.a,...p.stable.b].includes('y#1'))
 assert.equal(p.comparison.fixed.reversed,0)
 for(const day of p.optimized.days){
  const ids=day.stops.map(x=>d.slots[x.index]?.id).filter(k=>k&&k!=='y#1')
  assert.deepEqual(ids,(day.variant===2?p.stable.b:p.stable.a).filter(k=>ids.includes(k)))
 }
 const dynamic=optimizeFuture(futureDraft(work,stats,{...options,periodicMode:'dynamic'}),matrix)
 assert.equal(dynamic.stable,null)
 assert.equal(dynamic.optimized.distance,p.comparison.dynamic.distance)
 assert.throws(()=>futureDraft(work,stats,{...options,extraPercent:-1}),/增幅/)
})

test('自动推荐按增幅上限和单日新增冲突判断，自由分趟保持原结果',()=>{
 const d={slots:[{main:true,id:'a',trip:1}],options:{}}
 const stops=[{trip:1,index:0}]
 const plan={main:['a'],optimized:{distance:1000,days:[{day:'2026-12-01',variant:1,stops,issues:0}]}}
 const run=(meters,issues)=>stabilize(d,plan,[{active:[0],engine:{solve:()=>({meters,issues,stops})}}],
  r=>r.meters,days=>({days,distance:days[0].meters}),()=>{})
 assert.ok(run(1010,0).stable)
 assert.equal(run(1011,0).stable,null)
 assert.equal(run(990,1).stable,null)
 d.options.extraPercent=2
 assert.ok(run(1011,0).stable)
 d.options.free=true
 assert.equal(run(990,0),plan)
})
