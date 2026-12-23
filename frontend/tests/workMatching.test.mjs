import test from 'node:test'
import assert from 'node:assert/strict'
import {classify,matchWorkLibrary,libraryRows} from '../src/workMatching.js'
import {blankEdits,buildOwnership,conclusion} from '../src/parkingOwnership.js'
import {prepareWork} from '../src/workAnalysis.js'

const point=(seq,x,type='collect')=>({id:'p'+seq,seq,settings:{type,name:'点'+seq,longitude:118+x,latitude:36,radius:30,capacity:330,rules:{trip:2}}})
const event=(eventId,x)=>({eventId,carCode:'A',day:'2026-11-20',longitude:118+x,latitude:36,startTime:1795161600000,endTime:1795161720000})
const library={id:'lib',points:[point(1,0),point(2,.001,'skip'),point(3,.00032)]}
const raw={parameters:{startDate:'2026-11-20',endDate:'2026-11-20'},events:[event('a',.00008),event('b',-.0001),event('c',.001),event('d',.002),event('e',.00016)]}
test('标黑范围封顶、冲突和用途待确认',()=>{
 assert.equal(classify(event('x',.00122),library.points).state,'none')
 assert.equal(classify(event('x',0),[point(1,0),point(2,0,'skip')]).state,'pending')
 assert.equal(classify(event('x',0),[point(1,0,'unknown')]).state,'pending')
})
test('已匹配位置保留，只有剩余事件聚类，恢复不改原库',async()=>{
 const replay=async(url,o)=>{
  assert.equal(url,'/api/parking-analysis/replay')
  const {events}=JSON.parse(o.body)
  return {events:events.map(e=>({...e,hotspotId:'U1'})),groups:[]}
 }
 const run=(restored=[],rules=[])=>matchWorkLibrary(raw,library,rules,restored,replay)
 const result=await run()
 assert.equal(result.matching.matched,2)
 assert.equal(result.matching.pending,1)
 assert.equal(result.matching.skipped[0].eventId,'c')
 assert.equal(result.matching.unmatched,1)
 assert.equal((await run(['c'])).matching.unmatched,2)
 assert.deepEqual(await run(),result)
 assert.equal((await run([],[{eventIds:['a']}])).eventCount,3)
 assert.equal((await run([],[{date:'2026-11-20'}])).eventCount,0)
 assert.equal(raw.events[0].hotspotId,undefined)
 const t={libraryId:'lib',id:'route',rows:libraryRows(library),edits:blankEdits()}
 const model=buildOwnership(result,t)
 assert.equal(model.byEvent.get('a').parent,'facility:work:p1')
 assert.equal(model.byEvent.get('e').state,'pending')
 assert.equal(model.byEvent.get('d').state,'none')
 assert.ok(!model.byEvent.has('c'))
 const work=prepareWork({source:{task:{result},exclusions:[]},summary:{...conclusion(model),targetId:t.id},ownership:{cache:{route:t}}})
 assert.equal(work.points[0].bins[0].liter,330)
 assert.equal(work.points[0].rules.trip,2)
 assert.equal(work.records.length,4)
})

test('滚动周期沿用历史归属与标黑，恢复后按新位置重判',async()=>{
 const l={points:[{...point(1,0,'skip'),eventIds:['c']},{...point(2,.001),eventIds:['a']}]}
 const original={...raw,events:[raw.events[0],raw.events[2]]}
 const r=await matchWorkLibrary(original,l,[],[])
 assert.equal(r.matching.skipped[0].eventId,'c')
 assert.equal(r.events[0].hotspotId,'W002')
 const back=await matchWorkLibrary(original,l,[],['c'])
 assert.equal(back.matching.matched,2)
 assert.equal(back.matching.skipped.length,0)
})
