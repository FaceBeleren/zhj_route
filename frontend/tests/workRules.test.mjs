import test from 'node:test'
import assert from 'node:assert/strict'
import {restoreRules,inspectVisit,rulesFrom,newBin} from '../src/workRules.js'
import {analyzeWork} from '../src/workAnalysis.js'

const day='2026-12-01'
const stamp=clock=>Date.parse(day+'T'+clock+':00+08:00')
function sample(){
  const points=['西六路','物业南门','处置场','车队'].map((name,i)=>({
    key:'facility:'+i,name,type:['collect','collect','station','base'][i],bins:[newBin()]
  }))
  const records=[
    ['07:00',0,'A'],['08:00',2,'厂'],['08:10',3,'车队'],['08:34',1,'C'],
    ['08:39',1,'D'],['09:01',0,'B'],['09:40',1,'C']
  ].map(([clock,i,location],id)=>({eventId:String(id),parent:points[i].key,location,
    start:stamp(clock),end:stamp(clock)+120000,day,carCode:'甲'}))
  return restoreRules({targetId:5,points,records,days:[{day}],mergeMinutes:15,boundaries:{}})
}

test('旧版本补读登记时间，不覆盖桶数、人工约束或改写登记记录',()=>{
 const w=sample(),p=w.points[0]
 delete p.rules;delete p.registeredRules
 p.bins[0].count=10
 const plan={ownership:{cache:{5:{rows:[{facilityId:0,allowTimeEnd:'06:59:00'}]}}}}
 restoreRules(w,plan)
 assert.equal(p.rules.allowTimeEnd,'06:59:00')
 p.rules.allowTimeEnd='07:30'
 restoreRules(w,plan)
 assert.equal(p.rules.allowTimeEnd,'07:30')
 assert.equal(p.registeredRules.allowTimeEnd,'06:59:00')
 assert.equal(p.bins[0].count,10)
 assert.deepEqual(newBin(),{liter:660,count:6})
})

test('西六路两处各收一次，物业南门首站含两个停车位置，同位置回访单独统计',()=>{
 const w=sample(),p=w.points[1]
 Object.assign(p.rules,{tripMode:'fixed',trip:2,order:'first',allowTimeBegin:'08:30',finish:'09:00'})
 const a=analyzeWork(w),[west,gate]=a.rows
 assert.deepEqual(west.locations.map(l=>l.count),[1,1])
 assert.equal(west.daily,3960)
 assert.equal(gate.trips[0].trip,2)
 assert.equal(gate.trips[0].first,1)
 assert.equal(gate.trips[0].last,1)
 assert.deepEqual(gate.locations.map(l=>[l.location,l.active,l.count]),[['C',1,2],['D',1,1]])
 assert.equal(gate.daily,3960)
 assert.deepEqual(a.steps[4].issues,[])
 assert.equal(a.steps[4].rank,2)
 assert.deepEqual(a.steps[6].issues,['超过完成时间','非首个收运'])
 p.repeatVisits=true
 const b=analyzeWork(w)
 assert.equal(b.rows[1].daily,5940)
 assert.equal(b.steps[6].estimate,1980)
 assert.equal(b.visits.at(-1).estimate,1980)
 assert.equal(b.total.daily,b.steps.reduce((s,v)=>s+(v.estimate||0),0))
})

test('位置独立约束按位置顺序检查，优先限制只提示',()=>{
 const w=sample()
 w.points[1].positionSettings.D={name:'东门',rules:{...rulesFrom(),tripMode:'prefer',trip:1,order:'first'}}
 const v=analyzeWork(w).steps[4]
 assert.equal(v.name,'物业南门 · 东门')
 assert.deepEqual(v.issues,['非首个收运'])
 assert.deepEqual(v.notes,['实际第2趟'])
})
test('无场站不误判第一趟，跨车、失效日分别处理',()=>{
 const w=sample()
 w.records.push({...w.records[3],eventId:'other',carCode:'乙'})
 w.points[1].rules.tripMode='fixed'
 const r=analyzeWork(w).rows[1]
 assert.equal(r.unknownTrips,1)
 assert.equal(r.trips[0].count,2)
 w.days[0].status='查询失败'
 assert.equal(analyzeWork(w).rows[1].locations.length,0)
})
test('跨日准入、禁止时间及最晚完成按北京时间核对',()=>{
 const r={...rulesFrom(),allowTimeBegin:'22:00',allowTimeEnd:'02:00',barredTimeBegin:'23:00',barredTimeEnd:'00:20',finish:'00:30'}
 const visit=(start,end)=>inspectVisit({start:stamp(start),end:stamp(end)+(start>end?86400000:0)},r).issues
 assert.deepEqual(visit('23:58','00:04'),['禁止时段进入'])
 assert.deepEqual(visit('00:21','00:31'),['超过完成时间'])
 assert.deepEqual(visit('22:20','00:29'),[])
 assert.ok(visit('18:30','18:35').includes('不在准入时段'))
})
