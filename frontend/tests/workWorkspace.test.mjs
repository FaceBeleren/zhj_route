import test from 'node:test'
import assert from 'node:assert/strict'
import {workspace,reviewBody,reviewRows,acceptReview,differences,settingsOf} from '../src/workWorkspace.js'
import {canConfirm,comparison,suggestion} from '../src/workSchedule.js'
import {samplesOf,locate} from '../src/workGpsPlayback.js'

test('临时库按位置拆分，保留事件、频次和排除状态，二次打开不重复生成',async()=>{
 const work={points:[{key:'facility:1',name:'园区',type:'collect',bins:[{liter:660,count:6}],configured:{period:1,count:1}}],
 records:['auto','manual','skip'].map((state,i)=>({eventId:String(i),state,parent:'facility:1'}))}
 await workspace(work,(url,o)=>{
  assert.equal(url,'/api/work-libraries/preview')
  assert.equal(JSON.parse(o.body).records.length,2)
  return ['A','B'].map((location,i)=>({parent:'facility:1',location,eventIds:[String(i)],allocation:'按位置平分',
   settings:{name:'园区-'+location,capacity:1980,longitude:118+i,latitude:36}}))
 })
 assert.equal(work.points.length,2)
 assert.ok(work.points.every(p=>p.sharedConfig&&p.bins[0].liter===1980&&!suggestion(p)))
 assert.deepEqual(work.records.map(e=>e.parent),[...work.points.map(p=>p.key),'facility:1'])
 await workspace(work,()=>assert.fail())
 assert.equal(work.libraryId,undefined)
})
test('选择更新只改勾选字段，保留半径、坐标、未勾选修改，版本过期拒绝',()=>{
 const p={key:'a',libraryPointId:'1',libraryRevision:2,name:'北门',type:'unknown'}
 p.savedFields=settingsOf(p)
 const work={libraryId:'L',points:[p]},library={id:'L',points:[{id:'1',revision:2,seq:1,settings:{longitude:118,radius:15,name:p.name,type:p.type}}]}
 p.type='collect';p.name='南门'
 const rows=reviewRows(work,library,[])
 assert.equal(rows.length,2)
 const picked=rows.filter(x=>x.field==='type')
 const body=reviewBody(work,library,picked)
 assert.deepEqual(body.updates[0].settings,{longitude:118,radius:15,name:'北门',type:'collect'})
 library.points[0].revision++
 assert.throws(()=>reviewBody(work,library,reviewRows(work,library,[])))
 acceptReview(work,library,picked)
 assert.deepEqual(differences(work).map(x=>x.field),['name'])
 assert.equal(p.libraryRevision,3)
})
test('新位置只关联本次追加的库 ID',()=>{
 const p={key:'temp',name:'新位置',type:'collect'}
 const work={libraryId:'L',points:[p]}
 const library={id:'L',points:[{id:'old',seq:1,analysisKey:'temp',eventIds:[],settings:{longitude:118,latitude:36,radius:30}}]}
 const rows=reviewRows(work,library,[{analysisKey:'temp',parent:'facility:1',settings:{longitude:119,latitude:36},eventIds:['x']}])
 assert.equal(rows[0].key,p.key)
 library.points.push({id:'new',seq:2,analysisKey:'temp',revision:1})
 acceptReview(work,library,rows,1)
 assert.equal(p.libraryPointId,'new')
})
test('登记对照按周累计，冲突不可批量确认，保留已确认值',()=>{
 const r={configured:{period:7,count:2},calendar:{period:7,count:1,weekdays:[3,6]}}
 assert.equal(comparison(r),'一致')
 assert.ok(canConfirm(r))
 r.configured.period=4
 assert.equal(comparison(r),'频次冲突')
 assert.ok(!canConfirm(r))
 r.schedule={mode:'weekly',weekdays:[6],count:1}
 assert.equal(suggestion(r),r.schedule)
 const a={configured:{period:2,count:1},counts:{'2026-12-12':1}}
 assert.equal(suggestion(a).anchor,'2026-12-12')
 assert.equal(suggestion({...a,sharedConfig:true}),null)
})
test('GPS 时间排序、去重、插值、断档停留和首尾定位',()=>{
 const data=samplesOf([30,0,30,400].map(t=>({longitude:118+t/10000,latitude:36,equipmentTime:1795885136000+t*1000})).concat({equipmentTime:null}))
 assert.equal(data.length,3)
 assert.equal(locate(data,0),data[0])
 assert.ok(Math.abs(locate(data,data[0].time+15000).longitude-118.0015)<1e-8)
 assert.ok(locate(data,data[1].time+2000).gap)
 assert.equal(locate(data,Infinity),data.at(-1))
 assert.equal(locate([],0),null)
})
