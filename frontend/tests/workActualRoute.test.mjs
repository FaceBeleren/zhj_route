import test from 'node:test'
import assert from 'node:assert/strict'
import {actualDays,actualRoute} from '../src/workActualRoute.js'
import {visitsFor} from '../src/workAnalysis.js'

const day='2026-12-01'
const points=['collect','fuel','disposal','wash'].map(key=>({key,type:key,name:key}))
const records=['collect','fuel','collect','disposal','wash','collect'].map((parent,i)=>({
 parent,start:i*60000,end:i*60000+30000,carCode:'A',day,longitude:118+i/1000,latitude:36,eventId:String(i)
}))
test('实际顺序沿用作业访问，保留二访和卸料后的辅助停靠，不按频次过滤',()=>{
 const visits=visitsFor({records,points,boundaries:{},mergeMinutes:15})
 const route=actualRoute(visits.reverse())
 assert.deepEqual(route.markers.map(m=>m.name),records.map(e=>e.parent))
 assert.deepEqual(route.trips.map(t=>t.count),[2,1])
 assert.equal(route.hasDump,true)
 assert.equal(route.count,3)
 assert.equal(route.links.length,5)
 assert.deepEqual(route.trips[1].items.map(v=>v.id),['5','6'])
 assert.equal(route.markers[5].longitude,records[5].longitude)
})
test('按车和作业日隔离，保留空日并跳过无效日',()=>{
 const days=[{day},{day:'2026-12-02',status:'已排除'},{day:'2026-12-03'}]
 const rows=actualDays({days},[{car:'A',day},{car:'B',day},{car:'A',day:days[1].day}],'A')
 assert.deepEqual(rows.map(r=>r.items.length),[1,0,0])
 assert.equal(rows[1].status,'已排除')
})
test('未识别卸料或缺少坐标时保留访问，不虚构路线',()=>{
 const route=actualRoute([{trip:1,type:'collect',events:[{}]}])
 assert.equal(route.hasDump,false)
 assert.equal(route.count,1)
 assert.equal(route.markers.length,0)
})
