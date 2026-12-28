import test from 'node:test'
import assert from 'node:assert/strict'
import {unassignedForSkip,adjustLocations,mergeLocations,buildOwnership,blankEdits,moveEvents,conclusion,suggest,planParents} from '../src/parkingOwnership.js'

const point=(id,x)=>({facilityId:id,facilityName:'点'+id,longitude:118+x,latitude:36})
const event=(eventId,id,x,day='2026-11-11')=>({
  eventId,day,hotspotId:id,hotspotVisible:id.startsWith('P'),carCode:'A',startTime:1,endTime:60001,
  longitude:118+x,latitude:36
})
const data=()=>({
  events:[event('a','P1',0),event('b','P1',0,'2026-11-12'),event('c','U1',.0003),event('d','P2',.04)],
  groups:[{id:'P1',longitude:118,latitude:36},{id:'P2',longitude:118.04,latitude:36}],
  excludedEvents:[{...event('x','',.002),excludedReason:'时段外'}]
})
const target=()=>({rows:[point(1,0),point(2,.01)],edits:blankEdits(),radius:100,gap:20})
const manual={state:'manual',parent:'facility:2'}
test('切换岗位只改变建议，多位置同父点按日期去重，U 参与，远点未归属',()=>{
  const r=data(),before=structuredClone(r), t=target()
  const a=buildOwnership(r,t)
  assert.equal(a.parents[0].locations.size,2)
  assert.equal(a.parents[0].dayCount,2)
  assert.equal(a.parents[0].count,3)
  assert.equal(a.byEvent.get('d').state,'none')
  const b=buildOwnership(r,{...t,rows:[point(3,.04)]})
  assert.equal(b.byEvent.get('d').parent,'facility:3')
  assert.deepEqual(r,before)
  assert.deepEqual([...a.byEvent.keys()],[...b.byEvent.keys()])
})
test('重复绑定去重，缺坐标不参与，近似候选留空',()=>{
  const parents=planParents([point(1,0),point(1,0),point(2,.0001),point(3,NaN)])
  const r=suggest(point(0,0),parents,100,20)
  assert.equal(r.candidates.length,2)
  assert.equal(r.state,'pending')
  assert.equal(r.parent,'')
  assert.equal(suggest(point(0,0),parents,100,1).parent,'facility:1')
})
test('单次优先、改挂不重复，重算保留，不同目标隔离',()=>{
  const r=data(),t=target()
  t.edits.groups['a,b']=manual
  t.edits.singles.b={state:'skip',parent:''}
  t.radius=1
  const report=conclusion(buildOwnership(r,t))
  assert.equal(report.records.length,4)
  assert.equal(report.counts.skip,1)
  assert.equal(report.points[1].count,1)
  assert.equal(buildOwnership(r,target()).byEvent.get('a').state,'auto')
  r.events[0].hotspotId=r.events[1].hotspotId='U7'
  assert.equal(buildOwnership(r,t).byEvent.get('a').state,'manual')
  r.events[1].hotspotId='P8'
  const changed=buildOwnership(r,t)
  assert.deepEqual(changed.review,['a,b'])
  assert.equal(changed.byEvent.get('a').state,'auto')
  assert.equal(changed.byEvent.get('b').state,'skip')
})
test('整组与单条移入其他聚类，沿用目标组人工结果，原始分组不变',()=>{
  const r=data(),t=target()
  t.edits.groups.c=manual
  moveEvents(buildOwnership(r,t),t.edits,['a'],'U1')
  const m=buildOwnership(r,t)
  assert.equal(m.byEvent.get('a').parent,'facility:2')
  assert.equal(m.byEvent.get('b').parent,'facility:1')
  moveEvents(m,t.edits,['b'],'U1')
  const final=buildOwnership(r,t)
  assert.equal(final.locations.length,2)
  assert.equal(final.byEvent.size,4)
  assert.equal(final.parents[1].count,3)
  assert.equal(r.events[0].hotspotId,'P1')
  assert.deepEqual(final.review,[])
})
test('未计入停车仅明确补入，一条原始记录只算一次，取消后恢复',()=>{
  const r=data(),t=target()
  r.excludedEvents.push(r.excludedEvents[0],r.events[0])
  t.edits.singles.x=manual
  const report=conclusion(buildOwnership(r,t))
  assert.equal(report.records.filter(i=>i.supplement).length,1)
  assert.equal(report.records.length,5)
  delete t.edits.singles.x
  assert.equal(buildOwnership(r,t).byEvent.size,4)
})

test('多点归属保留独立位置，批量标黑、保存后恢复及一次撤销',()=>{
 const t=target(),r=data(),m=()=>buildOwnership(r,t)
 const groups=m().locations
 assert.equal(adjustLocations(t.edits,groups,'manual','facility:2').changed,3)
 assert.equal(m().parents[1].locations.size,3)
 const undo=structuredClone(t.edits)
 assert.equal(adjustLocations(t.edits,groups,'skip').changed,3)
 assert.equal(conclusion(m()).counts.skip,4)
 assert.equal(m().parents[1].count,0)
 const saved=JSON.parse(JSON.stringify(t.edits))
 adjustLocations(saved,groups,'restore')
 assert.deepEqual(saved,undo)
 t.edits=undo
 assert.equal(m().parents[1].count,4)
 assert.equal(m().parents[1].dayCount,2)
})

test('快捷操作保留单次改挂和补入项，自动建议标黑恢复后按最新半径判断',()=>{
 const r=data(),t=target()
 t.edits.singles.b=manual
 t.edits.singles.x=manual
 const groups=buildOwnership(r,t).locations
 assert.deepEqual(adjustLocations(t.edits,groups,'skip'),{changed:3,protectedCount:2})
 assert.equal(buildOwnership(r,t).parents[1].count,2)
 assert.equal(adjustLocations(t.edits,groups,'skip').changed,0)
 t.radius=2
 adjustLocations(t.edits,groups,'restore')
 assert.equal(buildOwnership(r,t).byEvent.get('c').state,'none')
 assert.equal(buildOwnership(r,t).byEvent.get('a').state,'auto')
 assert.deepEqual(t.edits.groups,{})
})

test('合并保留目标岗位、单次例外和全部事件，目标坐标变化不自动改挂',()=>{
 const r=data(),t=target(),before=structuredClone(r)
 t.edits.singles.b=manual
 const m=buildOwnership(r,t)
 assert.equal(mergeLocations(m,t.edits,m.locations,'P1'),true)
 const a=buildOwnership(r,t)
 assert.equal(a.locations.length,1)
 assert.equal(a.parents[0].count,3)
 assert.equal(a.parents[1].count,1)
 assert.equal(a.byEvent.size,4)
 assert.deepEqual(a.review,[])
 assert.deepEqual(r,before)
})
test('无目标、未勾选目标、含补入记录不执行合并',()=>{
 const r=data(),t=target()
 t.edits.singles.x=manual
 const m=buildOwnership(r,t),before=structuredClone(t.edits)
 for(const dest of ['','P1','P99'])assert.equal(mergeLocations(m,t.edits,m.locations,dest),false)
 assert.equal(mergeLocations(m,t.edits,m.locations.filter(g=>g.id!=='P1'),'P1'),false)
 assert.deepEqual(t.edits,before)
})

test('批量标黑按停车次数严格小于上界，仅限未归属，整批可恢复',()=>{
 const edits=blankEdits()
 const groups=[1,4,5,9,10].map(count=>({key:'g'+count,count,dayCount:1,state:'none',
  events:Array.from({length:count},(_,i)=>({eventId:count+'-'+i}))}))
 const extra=['auto','manual','pending','mixed','skip'].map(state=>({...groups[0],state,key:state}))
 const select=limit=>unassignedForSkip([...groups,...extra],edits,limit)
 assert.deepEqual(select(null),groups)
 assert.deepEqual(select(5),groups.slice(0,2))
 assert.deepEqual(select(10),groups.slice(0,4))
 for(const bad of ['',0,-1,1.5,NaN])assert.equal(select(bad).length,0)
 edits.singles['1-0']={state:'none'}
 edits.singles['4-0']={state:'none'}
 const before=structuredClone(edits)
 const chosen=select(5)
 assert.deepEqual(chosen,[groups[1]])
 assert.deepEqual(adjustLocations(edits,chosen,'skip'),{changed:1,protectedCount:1})
 adjustLocations(edits,chosen,'restore')
 assert.deepEqual(edits,before)
})
