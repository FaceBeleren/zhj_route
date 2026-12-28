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
