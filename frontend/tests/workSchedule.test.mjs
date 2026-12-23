import {previewTasks} from '../src/workRouteDraft.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {historical,registered,makeCalendar,validSchedule,suggestion} from '../src/workSchedule.js'
import {inferCalendar} from '../src/routePatterns.js'
const days=Array.from({length:30},(_,i)=>'2026-11-'+String(i+1).padStart(2,'0'))
function row(name,match){
 const counts=Object.fromEntries(days.filter(match).map(d=>[d,1]))
 return {key:name,name,type:'collect',volume:660,minutes:4,counts,calendar:inferCalendar(days,counts)}
}
test('隔日错峰跨月保留相位，周三周六按自然周延续',()=>{
 const a=row('A',(_,i)=>i%2===0),b=row('B',(_,i)=>i%2===1)
 const c=row('C',d=>[3,6].includes(new Date(d).getUTCDay()))
 const tasks=makeCalendar([a,b,c],'2026-12-01')
 assert.equal(tasks.length,30)
 assert.deepEqual(tasks[0].tasks.map(t=>t.name),['A'])
 assert.deepEqual(tasks[1].tasks.map(t=>t.name),['B','C'])
 assert.equal(tasks[1].volume,1320)
 assert.equal(tasks[1].minutes,8)
 assert.equal(historical(a).anchor,days[0])
 assert.equal(registered(b,{period:2,count:1}).anchor,days[1])
})
test('人工确认优先，含糊登记频次、未知相位、非收运均不自动排入',()=>{
 const a=row('A',()=>true)
 a.schedule={mode:'weekly',weekdays:[3],count:2}
 const b=row('B',()=>false)
 b.configured={period:7,count:2}
 b.useConfig=true
 assert.equal(suggestion(b),null)
 assert.ok(!validSchedule(registered(b,{period:2,count:1})))
 const tasks=makeCalendar([a,b,{...a,type:'fuel'}],'2026-12-01')
 assert.equal(tasks[0].tasks.length,0)
 assert.equal(tasks[1].count,2)
 assert.equal(tasks[1].minutes,8)
 assert.equal(tasks[1].tasks[0].confirmed,true)
})

test('每日任务预览遵守最少出现天数，保留确认的低频位置，排除缺坐标的位置',()=>{
 const base={...row('A',()=>true),active:1,longitude:118,latitude:36}
 const manual={...base,key:'B',schedule:{mode:'weekly',weekdays:[2],count:2}}
 const tasks=previewTasks([base,manual,{...manual,key:'C',latitude:null}],'2026-12-01',3)
 assert.deepEqual(tasks[0].tasks.map(t=>t.key),['B'])
 assert.equal(tasks[0].count,2)
 assert.equal(tasks[1].count,0)
})
