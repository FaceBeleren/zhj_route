import {gpsMileage,gpsCaption} from '../src/workGpsMileage.js'
import {dailySummary} from '../src/workDailyOptimize.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {backtest,replayOrders,trackLength,mileageSummary,pairedMileage} from '../src/workBacktest.js'

const epoch=Date.parse('2026-12-01T23:58:00+08:00')
const visits=['base','A','B','X','A','dump','B','end'].map((key,i)=>({
 key,type:['base','dump','end'].includes(key)?'base':'collect',trip:i>5?2:1,start:epoch+i*30000,end:epoch+(i+1)*30000
}))
const slots=['A','B','A'].map((key,i)=>({key,n:i===2?2:1,trip:1}))
const plan={original:[0,1,2],order:[1,2,0]}
const sample=i=>({latitude:36,longitude:118+i/1000,equipmentTime:String(epoch+i*30000)})
test('冻结端点、辅助和未覆盖位置，二访保留，绝不跨趟调序',()=>{
 const {routes,unmatched}=replayOrders(visits,slots,plan)
 assert.equal(unmatched,2)
 assert.deepEqual(routes[2],[0,2,4,3,1,5,6,7].map(i=>visits[i]))
 assert.deepEqual(routes[0],visits)
})
test('GPS 截取首末停靠，乱序时间去重，断档与漂移不记为零',()=>{
 const p=trackLength([3,2,1,0,1,-5].map(sample),epoch,epoch+60000)
 assert.ok(p.gps>170&&p.gps<190)
 assert.equal(trackLength([0,12].map(sample),epoch,epoch+360000).gps,null)
 assert.equal(trackLength([sample(0),{...sample(1),longitude:119}],epoch,epoch+30000).gps,null)
})
test('跨日取两天 GPS，有向 OD 同口径比较，日期与累计联动',async()=>{
 const rows=[...new Set(visits.map(v=>v.key))].map((key,i)=>({key,longitude:118+i/1000,latitude:36}))
 const history=[{day:'2026-12-01',items:visits},{day:'2026-12-02',items:[],status:'已排除'}]
 const load=async(url,opts)=>url.includes('/cached')?JSON.parse(opts.body).map(e=>({meters:e.fromLongitude>e.toLongitude?200:100,seconds:5})):
  {points:(url.endsWith('01')?[0,1,2,3]:[4,5,6,7,8]).map(sample)}
 const run=api=>backtest(history,{},'A',rows,{slots},plan,api,new AbortController().signal)
 const data=await run(load)
 assert.equal(data.length,1)
 assert.equal(data[0].actual,900)
 assert.equal(data[0].experience,900)
 assert.equal(data[0].optimized,1000)
 assert.ok(data[0].gps>520&&data[0].gps<550)
 const both=[...data,{day:'other',gps:null,actual:10,experience:20,optimized:30,unmatched:0}]
 assert.equal(mileageSummary(both).actual,910)
 assert.equal(mileageSummary(both,'other').gps,null)
 const broken=await run((url,opts)=>url.includes('/cached')?JSON.parse(opts.body).map(()=>null):url.includes('/resolve')?Promise.reject(Error('缺少道路')):load(url,opts))
 assert.equal(mileageSummary(broken).roadDays,0)
 assert.equal(mileageSummary(broken).gpsDays,1)
})

test('同日对比只取 GPS 和道路均有效的日期，调序效果按全部道路有效日统计',()=>{
 const paired=pairedMileage([{actual:100,experience:140,optimized:99,gps:120,unmatched:0},
  {actual:20,optimized:25,gps:null},{gps:200},{note:'记录不足'}])
 assert.deepEqual([paired.gpsDays,paired.gps,paired.actual,paired.optimized,paired.shorter,paired.longer],[1,120,100,99,1,0])
})

const gapTrack=Array.from({length:61},(_,i)=>sample(i*2)).filter((_,i)=>i<=10||i>=21)
const runGap=(api,signal=new AbortController().signal)=>gpsMileage(gapTrack,epoch,epoch+3600000,api,signal)
test('断档只补缺失路段，GPS 和道路分列，两种回测累计一致',async()=>{
 const calls=[]
 const data=await runGap(async(url,o)=>{
  calls.push(url)
  if(url.includes('cached'))return [null]
  const edge=JSON.parse(o.body)
  assert.equal(edge.fromLongitude,sample(20).longitude)
  assert.equal(edge.toLongitude,sample(42).longitude)
  return {meters:2345,seconds:320}
 })
 assert.equal(calls.length,2)
 assert.equal(data.gpsGaps,1)
 assert.equal(data.gpsAdded,2345)
 assert.equal(data.gps,data.gpsMeasured+2345)
 assert.ok(data.gpsMeasured>8700&&data.gpsMeasured<8900)
 const rows=[{day:'A',before:200,after:120,actual:200,...data},{day:'B',before:100,after:80,actual:100,gps:85}]
 const historic=mileageSummary(rows),daily=dailySummary(rows.map(result=>({result})))
 assert.equal(daily.gps,historic.gps)
 assert.equal(daily.gpsAdded,2345)
 assert.equal(gpsCaption(daily),gpsCaption(historic))
 assert.equal(gpsCaption(mileageSummary(rows,'B')),'')
 assert.equal(daily.saving,100)
})
test('优先使用库内道路，补算失败不输出残缺里程，取消请求向上传递',async()=>{
 const hit=await runGap(async url=>url.includes('/cached')?[{meters:2300,seconds:200}]:null)
 assert.equal(hit.gpsAdded,2300)
 const fail=await runGap(async()=>{throw Error('no road')})
 assert.equal(fail.gps,null)
 assert.match(fail.note,/补算失败/)
 const controller=new AbortController()
 await assert.rejects(runGap(async()=>{controller.abort();throw Error()},controller.signal),{name:'AbortError'})
})
test('孤立跳点剔除，首尾缺失或大段无定位拒绝补算',()=>{
 const clean=trackLength([sample(0),sample(2),sample(3)],epoch,epoch+90000)
 const repaired=trackLength([sample(0),{...sample(1),longitude:119},sample(2),sample(3)],epoch,epoch+90000)
 assert.equal(repaired.gps,clean.gps)
 assert.equal(repaired.gpsFiltered,1)
 assert.equal(trackLength(gapTrack,epoch-310000,epoch+3600000).gps,null)
 assert.equal(trackLength(gapTrack.filter(p=>+p.equipmentTime<epoch+120000||+p.equipmentTime>=epoch+2400000),epoch,epoch+3600000).gps,null)
})
