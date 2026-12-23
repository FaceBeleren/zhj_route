import test from 'node:test'
import assert from 'node:assert/strict'
import {buildDraft,defaults} from '../src/workRouteDraft.js'
import {costs,pairs} from '../src/workRoadCosts.js'
import {optimize} from '../src/workRouteOptimize.js'

const loc=(key,x,type='collect')=>({key,name:key,longitude:118+x/1000,latitude:36,type,minutes:1,active:4,counts:{},
 schedule:{mode:'interval',anchor:'2026-12-01',period:1,count:1}})
function sample(){
 const work={days:[1,2,3,4].map(i=>({day:'2026-11-2'+i})),records:[],params:{carCodes:['A'],endDate:'2026-11-30'}}
 const rows=[loc('车队',0,'base'),loc('卸料',10,'disposal'),loc('A',1),loc('B',8),loc('C',4),loc('石榴苑',2),
  loc('工业园',6),loc('物业南门',12),loc('D',11),{...loc('偶发',20),schedule:null,active:1}]
 rows[5].schedule.period=2
 rows[6].schedule.period=2
 rows[6].schedule.anchor='2026-12-02'
 rows[7].rules={tripMode:'fixed',trip:2,order:'first',allowTimeBegin:'08:00'}
 const visits=work.days.flatMap(({day})=>['A','B','C','石榴苑','工业园','D','物业南门'].map((key,i)=>({
  key,day,type:'collect',tripKnown:true,trip:i<5?1:2,rank:i<5?i+1:i-4,size:i<5?5:2,
  start:Date.parse(day+'T04:00:00+08:00')+60000*i
 })))
 const stats={rows,visits}
 const options=defaults(work,stats)
 return {work,stats,options}
}
test('两趟共用一份执行顺序，保留交替相位、卸料、首个收运及准入时间',async()=>{
 const {work,stats,options}=sample()
 const d=buildDraft(work,stats,options)
 assert.equal(d.excluded.length,1)
 assert.ok(!pairs(d).some(([a,b])=>a.name==='石榴苑'&&b.name==='工业园'))
 const result=optimize(d,await costs(d))
 assert.ok(result.baseline.issues>0)
 assert.equal(result.optimized.issues,0)
 assert.equal(result.optimized.days.length,30)
 const n=d.slots.length
 for(const [i,day] of result.optimized.days.entries()){
  const actual=day.stops.map(x=>x.index)
  assert.deepEqual(actual.filter(k=>k<n),result.order.filter(k=>d.slots[k].days[i]))
  assert.deepEqual(actual.filter(k=>k>=n),[n+1,n+1,n])
  const tasks=actual.filter(k=>k<n).map(k=>d.slots[k].name)
  assert.deepEqual(tasks.slice().sort(),['A','B','C','D','物业南门',i%2?'工业园':'石榴苑'].sort())
  assert.equal(tasks.at(-2),'物业南门')
  assert.ok(day.stops.find(x=>d.slots[x.index]?.name==='物业南门').arrival>=8*3600)
 }
})
test('同一位置每天两次分别识别，偶发二访不会改变其他位置任务数',async()=>{
 const {work,stats,options}=sample()
 stats.rows[2].schedule.count=2
 stats.visits.push(...work.days.map(({day})=>({key:'A',day,trip:2,tripKnown:true,type:'collect',rank:2,size:3,start:Date.parse(day)})))
 const d=buildDraft(work,stats,options)
 assert.deepEqual(d.slots.filter(s=>s.name==='A').map(s=>s.trip),[1,2])
 const r=optimize(d,await costs(d))
 assert.deepEqual(r.order.map(k=>d.slots[k]).filter(s=>s.name==='A').map(s=>s.n),[1,2])
})
test('直线试排减少往返，基准与优化使用相同的周期任务',async()=>{
 const {work,stats,options}=sample()
 stats.rows[7].rules={}
 const d=buildDraft(work,stats,options)
 const r=optimize(d,await costs(d))
 assert.ok(r.optimized.distance<r.baseline.distance)
 assert.deepEqual(r.optimized.days.map(x=>x.stops.length),r.baseline.days.map(x=>x.stops.length))
})
test('道路点对有方向，命中缓存不再请求，换坐标后不沿用，拒绝直线回退',async()=>{
 const {work,stats,options}=sample()
 const d=buildDraft(work,stats,{...options,road:true})
 const records=new Map()
 const cache=async()=>({read:async()=>records,save:async x=>records.set(x.id,x),close(){}})
 let calls=0
 const api=async(url,req)=>{
  calls++
  const b=JSON.parse(req.body)
  assert.equal(b.fromFacilityId,undefined)
  return {pathSource:'BAIDU_ONLINE',distanceMeters:b.fromLongitude<b.toLongitude?100:150,durationSeconds:50}
 }
 const m=await costs(d,api,null,undefined,cache)
 assert.equal(m.A.B.meters,100)
 assert.equal(m.B.A.meters,150)
 const n=calls
 await costs(d,api,null,undefined,cache)
 assert.equal(calls,n)
 d.base.longitude+=.001
 await assert.rejects(()=>costs(d,async()=>({pathSource:'DIRECT'}),null,undefined,cache),/未取得百度/)
})
test('多车混合与无卸料点均明确提示',()=>{
 const {work,stats,options}=sample()
 assert.throws(()=>buildDraft(work,stats,{...options,dump:''}),/卸料点/)
 work.params.carCodes.push('B')
 assert.throws(()=>buildDraft(work,stats,options),/单选/)
})
