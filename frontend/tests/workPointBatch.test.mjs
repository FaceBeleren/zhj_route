import test from 'node:test'
import assert from 'node:assert/strict'
import {changes,newPositions} from '../src/workPointBatch.js'
import {prepareRoads,edgeCosts} from '../src/workRoadCosts.js'

const settings={name:'A',latitude:36,longitude:118,type:'unknown',radius:30,rules:{order:'first',trip:3}}
const point={id:'a',parent:'@none',revision:3,settings,eventIds:['e1']}
const points=[point,{...point,id:'b'}]
test('批量用途保留其他属性、原数据和版本',()=>{
 const rows=changes(points,['a'],'type','collect')
 assert.equal(rows.length,1)
 assert.equal(rows[0].revision,3)
 assert.equal(rows[0].settings.capacity,3960)
 assert.equal(rows[0].settings.rules.order,'first')
 assert.equal(settings.type,'unknown')
 assert.equal(changes(points,['a','b'],'type','skip').length,2)
 assert.throws(()=>changes(points,['a'],'capacity',{liter:660,count:6}))
})
test('时间、趟次和规划频次独立修改',()=>{
 const p={...point,settings:{...settings,type:'collect'}}
 const r=changes([p],['a'],'time',{allowTimeBegin:'04:45',allowTimeEnd:''})[0]
 assert.equal(r.settings.rules.trip,3)
 assert.equal(r.settings.rules.allowTimeBegin,'04:45')
 assert.equal(changes([p],['a'],'trip',{tripMode:'fixed',trip:2})[0].settings.rules.order,'first')
 assert.throws(()=>changes([p],['a'],'schedule',{count:0}))
 assert.equal(changes([p],['a'],'capacity',{liter:660,count:10})[0].settings.capacity,6600)
})
test('只推荐无重叠且超出已有范围的位置',()=>{
 const far={...point,settings:{...settings,latitude:36.1}}
 assert.deepEqual(newPositions([far,{...point,eventIds:['x']},{...far,eventIds:['x']}],points).map(p=>p.i),[2])
})
test('后台道路按坐标方向去重并忽略同址',async()=>{
 const a={...settings,key:'a'},b={...a,key:'b',longitude:119}
 const api=async(url,opt)=>{
  assert.equal(JSON.parse(opt.body).length,2)
  return {total:2,reused:2,failed:0,done:0,state:'done'}
 }
 await prepareRoads([[a,a],[a,b],[a,b],[b,a]],api,null,j=>assert.equal(j.remaining,0))
})

test('重复计算已缓存任务只查一次，不建后台任务或访问百度',async()=>{
 const a={...settings,key:'a'},b={...a,key:'b',longitude:119}
 let calls=0
 const api=async(url,opt)=>{
   calls++
   assert.match(url,/cached/)
   return JSON.parse(opt.body).map(()=>({meters:20,seconds:4}))
 }
 const matrix=await edgeCosts([[a,b],[a,a],[a,b]],true,0,api,null,undefined,undefined,true,j=>assert.equal(j.reused,1))
 assert.equal(matrix.a.b.meters,20)
 assert.equal(matrix.a.a.meters,0)
 assert.equal(calls,1)
})
