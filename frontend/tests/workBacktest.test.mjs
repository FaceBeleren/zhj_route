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
 assert.deepEqual([paired.gpsDays,paired.gps,paired.actual,paired.optimized,paired.shorter,paired.longer],[1,120,100,99,1,1])
})
