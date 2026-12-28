import test from 'node:test'
import assert from 'node:assert/strict'
import {circuitDays,circuitGps} from '../src/workCircuit.js'
import {dayInput} from '../src/workDailyOptimize.js'
import {actualRoute} from '../src/workActualRoute.js'

const day='2026-12-01',car='A',work={days:[{day}]}
const options={base:'base',dump:'disposal',departure:'04:00'}
const rows=['base','collect','disposal','fuel'].map((key,i)=>({key,name:key,type:key,longitude:118+i*.01,latitude:36}))
const time=Date.parse(day+'T05:00:00+08:00')
function build(keys){
 const visits=keys.split(' ').map((k,i)=>({...rows.find(r=>r.key===k),day,car,start:time+i*60000,end:time+(i+1)*60000,events:[rows[0]]}))
 const original=structuredClone(visits)
 const [d]=circuitDays(work,{rows,visits},car,options)
 assert.deepEqual(visits,original)
 return d
}
test('道路补齐首末站，首尾收运点都可移动，末次卸料与回场有记录时不重复',()=>{
 const d=build('collect disposal disposal fuel collect')
 assert.deepEqual(d.items.map(v=>v.trip),[1,1,1,1,2,2,2,2])
 assert.deepEqual(d.circuit.added,['出车','卸料','回场'])
 assert.equal(dayInput(d,rows).stops.filter(s=>!s.fixed).length,2)
 assert.deepEqual(build('base collect disposal base').circuit.added,[])
 assert.deepEqual(actualRoute(build('base collect base').items).markers.map(m=>m.name),['base','collect','disposal','base'])
})
test('回场后再次出车去处理厂不算早班卸料，缺出车定位只保留道路比较',async()=>{
 const {circuit}=build('collect')
 const load=(...ids)=>async()=>({points:ids.map((id,i)=>({...rows[id],equipmentTime:time+(i-1)*60000}))})
 const signal=new AbortController().signal
 const late=await circuitGps(circuit,load(0,1,0,2),null,signal)
 assert.equal(late.gps,null)
 assert.equal(late.dumpVerified,false)
 const missing=await circuitGps(circuit,load(1,1,2,0),null,signal)
 assert.equal(missing.gps,null)
 assert.match(missing.note,/出车/)
})

import {excludedMileage,mileageChange} from '../src/workGpsMileage.js'
import {dailySummary} from '../src/workDailyOptimize.js'
test('两种回测单列 GPS 或道路缺失日期，补算成功和未执行日期不排除',()=>{
 const rows=[{day:'12-06',actual:20,optimized:18,gps:null,note:'未识别出车定位'},
  {day:'12-09',actual:30,optimized:27,note:'未核实卸料'},
  {day:'12-10',actual:10,optimized:9,gps:11,gpsGaps:1,note:'补算成功'},
  {day:'12-11',actual:0,optimized:0,gps:0}]
 const days=rows.map(({day,actual,optimized,...rest})=>({day,result:{before:actual,after:optimized,...rest}}))
 days.push({day:'未计算'},{day:'不可用',result:{error:'道路缺失'}})
 assert.deepEqual([...excludedMileage(rows)],[['12-06','未识别出车定位'],['12-09','未核实卸料']])
 assert.deepEqual([...excludedMileage(days)],[...excludedMileage(rows),['不可用','道路缺失']])
 assert.equal(dailySummary(days).count,2)
 const same=dailySummary(days.filter(d=>Number.isFinite(d.result?.gps)))
 assert.deepEqual([same.count,same.before,same.after,same.gps],[2,10,9,11])
})

test('与司机 GPS 对比保留增减方向，空值不计为零',()=>{
 assert.equal(mileageChange(4451566,4335529),'少走 116.037 km')
 assert.equal(mileageChange(1400,1500),'多走 0.100 km')
 assert.equal(mileageChange(10,10),'持平')
 assert.equal(mileageChange(null,10),'—')
})

import {gpsReviews,reviewedRows} from '../src/workCircuit.js'
test('仅人工确认时补车队到首条定位，后半段沿用实测，跨页面共享且允许撤销',async()=>{
 const {circuit}=build('collect')
 const points=[1,2,0].map((id,i)=>({...rows[id],equipmentTime:time-120000+i*180000}))
 const signal=new AbortController().signal
 const load=async()=>({points})
 const api=async(url,options)=>{
  assert.ok(url.includes('cached'))
  return JSON.parse(options.body).map(()=>({meters:1350,seconds:120}))
 }
 const raw=await circuitGps(circuit,load,api,signal)
 assert.equal(raw.gps,null)
 const patch=await circuitGps(circuit,load,api,signal,undefined,true)
 assert.equal(patch.gps,patch.gpsMeasured+1350)
 assert.equal(patch.startRepair.first.time,time-120000)
 assert.equal(patch.gpsGaps,1)
 const history=[{day,circuit}]
 const daily=[{day,result:{before:100,after:90,...raw}}]
 const report=[{day,actual:100,optimized:90,...raw}]
 const [review]=gpsReviews(daily,history,car)
 const saved=JSON.parse(JSON.stringify({[review.id]:{key:review.key,patch}}))
 assert.equal(reviewedRows(daily,gpsReviews(daily,history,car,saved))[0].result.gps,patch.gps)
 assert.equal(reviewedRows(report,gpsReviews(report,history,car,saved))[0].gps,patch.gps)
 assert.equal(reviewedRows(daily,gpsReviews(daily,history,car))[0].result.gps,null)
 assert.equal(gpsReviews(report,history,'B',saved)[0].patch,null)
 assert.equal(gpsReviews(report,[{day,circuit:{...circuit,from:time+1}}],car,saved)[0].patch,null)
 assert.equal(gpsReviews([{...report[0],dumpVerified:false}],history,car).length,0)
 assert.equal(gpsReviews([{...report[0],gpsEnd:null}],history,car).length,0)
 await assert.rejects(circuitGps(circuit,async()=>({points:points.slice(1)}),api,signal,undefined,true),/没有有效定位/)
})

import {dumpReturns,previewReturn} from '../src/workCircuit.js'
import {pairedMileage} from '../src/workBacktest.js'
test('首次回场后查同日往返，分段核算不跨停场空档，确认和撤销同时作用于两处回测',async()=>{
 const {circuit}=build('collect')
 const point=(id,min)=>({...rows[id],equipmentTime:time+min*60000})
 const points=[point(0,-2),point(1,0),point(0,2),point(0,360),point(1,361),point(2,362),point(2,365),point(0,367)]
 const load=async()=>({points})
 const signal=new AbortController().signal
 const raw=await circuitGps(circuit,load,null,signal)
 assert.equal(raw.gps,null)
 assert.equal(raw.returns.length,1)
 const [trip]=raw.returns
 assert.deepEqual(trip,{start:time+360*60000,arrival:time+362*60000,departure:time+365*60000,end:time+367*60000})
 const history=[{day,circuit}]
 const daily=[{day,result:{before:100,after:90,...raw}}]
 const replay=[{day,actual:100,experience:110,optimized:95,...raw}]
 const [item]=gpsReviews(daily,history,car)
 assert.equal(item.late,true)
 const patch=await previewReturn(item,trip,load,null,signal)
 assert.equal(patch.gpsGaps,0)
 assert.equal(patch.gps,patch.returnTrip.main+patch.returnTrip.distance)
 const saved=JSON.parse(JSON.stringify({[item.id]:{key:item.key,patch}}))
 const apply=(list,store)=>reviewedRows(list,gpsReviews(list,history,car,store))
 assert.equal(dailySummary(apply(daily,saved)).gps,patch.gps)
 assert.equal(pairedMileage(apply(replay,saved)).gps,patch.gps)
 assert.equal(dailySummary(apply(daily,{})).gpsDays,0)
 assert.equal(pairedMileage(apply(replay,{})).gpsDays,0)
 assert.equal(raw.gps,null)
 assert.equal(gpsReviews([{...replay[0],returns:[]}],history,car,saved)[0].patch,null)
 assert.equal(gpsReviews([{...replay[0],returns:undefined}],history,car,saved)[0].patch.gps,patch.gps)
 assert.deepEqual(dumpReturns(points.slice(0,-1),circuit,raw.gpsEnd),[])
 assert.deepEqual(dumpReturns([...points.slice(0,-1),point(0,1440)],circuit,raw.gpsEnd),[])
 assert.equal(dumpReturns([...points,point(2,380),point(0,385)],circuit,raw.gpsEnd).length,2)
 await assert.rejects(previewReturn(item,trip,async()=>({points:points.slice(0,-1)}),null,signal),/变化/)
})
