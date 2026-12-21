import test from 'node:test'
import assert from 'node:assert/strict'
import {analyzeWork,prepareWork,frequency,visitsFor} from '../src/workAnalysis.js'

const days=Array.from({length:30},(_,i)=>'2026-11-'+String(i+1).padStart(2,'0'))
function event(day,id,min=0,parent='facility:1',carCode='A'){
 const start=Date.parse(day+'T04:00:00+08:00')+min*60000
 return {eventId:id,day,carCode,start,end:start+120000,parent}
}
function sample(){
 return {points:[{key:'facility:1',name:'居民点',type:'collect',bins:[{liter:660,count:1}]},
 {key:'station',type:'station',bins:[]}],mergeMinutes:15,boundaries:{},days:days.map(day=>({day})),
 records:days.filter((_,i)=>i%3===0).map((day,i)=>event(day,String(i)))}
}
test('660 L 每三天一次，历史和人工频次分别保留',()=>{
 const w=sample()
 assert.equal(analyzeWork(w).total.daily,220)
 w.points[0].manual={period:1,count:2}
 const row=analyzeWork(w).rows[0]
 assert.equal(row.daily,1320)
 assert.deepEqual(row.inferred,{period:3,count:1})
 w.points[0].bins=[]
 assert.equal(analyzeWork(w).total.daily,null)
})
test('同父点多次停车，回访与跨车独立，卸料后重新分趟',()=>{
 const w=sample(),d=days[0]
 w.records=[event(d,'a'),event(d,'b',4),event(d,'c',8,'station'),event(d,'d',12),event(d,'e',1,'facility:1','B')]
 const a=analyzeWork(w)
 assert.equal(a.visits.length,4)
 assert.equal(a.visits[0].stop,4)
 assert.equal(a.visits[0].span,6)
 assert.equal(a.visits.at(-1).car,'B')
 assert.equal(a.visits[2].trip,2)
 assert.equal(a.typical.filter(t=>t.car==='A').length,2)
 assert.equal(a.rows[0].count,3)
 assert.equal(a.rows[0].daily,null)
 w.boundaries.b='split'
 assert.equal(visitsFor(w).length,5)
 w.boundaries.b='join';w.mergeMinutes=0
 assert.equal(visitsFor(w).length,4)
})
test('未归属及非收运不参与，排除日不进入频次分母',()=>{
 const w=sample()
 w.records.push(event(days[0],'x',10,''),{...event(days[0],'y',15),state:'skip'})
 w.days[0].status='查询失败'
 const a=analyzeWork(w)
 assert.equal(a.total.days,29)
 assert.equal(a.rows[0].count,9)
 assert.equal(a.visits.length,10)
})
test('工作日、每天两次、仅一天和中途新增',()=>{
 const counts=ds=>Object.fromEntries(ds.map(d=>[d,1]))
 assert.deepEqual(frequency(days,counts(days.filter(d=>![0,6].includes(new Date(d).getUTCDay())))).adopted,{period:7,count:5})
 assert.equal(frequency(days,counts(days.slice(-10))).adopted,null)
 assert.equal(frequency(days,counts(days.slice(-1))).adopted,null)
 assert.deepEqual(frequency(days,Object.fromEntries(days.map(d=>[d,2]))).adopted,{period:1,count:2})
})
test('读取旧停车快照，夜班跨日与补入事件去重，使用目标岗位桶配置',()=>{
 const e=event(days[1],'e')
 const plan={summary:{id:'abc',targetId:'3613',points:[{key:'facility:1',name:'A'}],records:[e,e]},
  ownership:{cache:{3613:{id:3613,rows:[{facilityId:1,facilityType:6,containerInfo:'240/2,660/1'}]}}},
  source:{exclusions:[],task:{result:{events:[],excludedEvents:[{...e,startTime:e.start,endTime:e.end}],
   parameters:{startDate:days[0],endDate:days[1],dailyStart:'20:00',dailyEnd:'06:00'},
   coverage:days.slice(0,2).map(day=>({day,status:'SUCCESS'}))}}}}
 const original=structuredClone(plan)
 const w=prepareWork(plan,[{facilityId:1,frequencyPeriod:3,frequencyCollectCount:1}])
 assert.equal(w.records.length,1)
 assert.equal(w.records[0].day,days[0])
 assert.equal(analyzeWork(w).total.daily,380)
 assert.equal(analyzeWork(w).total.days,1)
 assert.deepEqual(plan,original)
})