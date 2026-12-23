import test from 'node:test'
import assert from 'node:assert/strict'
import {windowChanges,applyWindows} from '../src/workWindowSync.js'
import {optimize} from '../src/workRouteOptimize.js'
test('旧方案同步准入与禁入时间，保留手工趟次，旧到达 04:24 在 04:45 才开始服务',()=>{
 const p={key:'a',libraryPointId:'id',type:'collect',libraryRevision:1,rules:{allowTimeBegin:'04:00:00',tripMode:'fixed',trip:1,order:'first'}}
 const work={libraryId:'lib',points:[p]}
 const library={id:'lib',points:[{id:'id',revision:2,settings:{type:'collect',rules:{
  allowTimeBegin:'04:45:00',allowTimeEnd:'23:59:00',barredTimeBegin:'00:00:00',barredTimeEnd:'04:44:59',order:'any'
 }}}]}
 assert.deepEqual(windowChanges(work,{...library,id:'other'}),[])
 const changes=windowChanges(work,library)
 assert.equal(changes.length,1)
 const arrival=()=>{
  const draft={calendar:['2026-12-24'],departure:4*60,slots:[{key:'a',rule:p.rules,n:1,trip:1,daily:true,days:[true],minutes:3}],base:{key:'b'},dump:{key:'d',minutes:2}}
  const e={meters:1,seconds:1440}
  return optimize(draft,{b:{a:e},a:{d:e},d:{b:e}}).optimized.days[0].stops[0].arrival
 }
 assert.equal(arrival(),264*60)
 applyWindows(changes)
 assert.equal(arrival(),285*60)
 assert.equal(p.rules.order,'first')
 assert.equal(p.libraryRevision,1)
 assert.equal(p.windowRevision,2)
 p.rules.allowTimeBegin='05:00:00'
 assert.deepEqual(windowChanges(work,library),[])
})
