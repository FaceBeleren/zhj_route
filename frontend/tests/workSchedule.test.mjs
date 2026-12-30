import {previewTasks} from '../src/workRouteDraft.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import {ratioSchedules,historical,registered,makeCalendar,validSchedule,suggestion} from '../src/workSchedule.js'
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

import {batchSchedules} from '../src/workSchedule.js'
test('批量登记保留错开的隔日相位，父点参考可明确采用，每日无访问也能排',()=>{
 const a=row('A',(_,i)=>i%2===0),b=row('B',(_,i)=>i%2===1)
 const configured={count:1,period:2}
 const target={anchor:'2026-12-01'}
 const out=batchSchedules([{...a,configured,sharedConfig:true},{...b,configured},
  {configured:{count:1,period:1}},{configured},{configured:{count:2,period:7}},{}],'registered',target)
 assert.equal(out[0].parent,true)
 assert.notEqual(out[0].schedule.anchor,out[1].schedule.anchor)
 assert.equal(out[2].schedule.anchor,target.anchor)
 assert.ok(out.slice(0,3).every(x=>!x.reason&&validSchedule(x.schedule)))
 assert.ok(out.slice(3).every(x=>x.reason))
})
test('批量用历史、每周固定和恢复建议不改变原始记录',()=>{
 const rows=[row('A',()=>true),{key:'B'}]
 const target={mode:'weekly',count:1,weekdays:[3,6]}
 const result=batchSchedules(rows,'target',target)
 assert.deepEqual(result[0].schedule,target)
 assert.notEqual(result[0].schedule.weekdays,result[1].schedule.weekdays)
 assert.ok(batchSchedules(rows,'target',{...target,weekdays:[]}).every(x=>x.reason))
 assert.equal(batchSchedules(rows,'history',target).filter(x=>!x.reason).length,1)
 assert.equal(batchSchedules([{...rows[0],schedule:target}],'reset',target)[0].schedule,null)
 assert.equal(rows[0].schedule,undefined)
})

test('按有效日折算，门槛含等号，不覆盖已确认或无访问点',()=>{
 const active=n=>({key:n,type:'collect',counts:Object.fromEntries(days.slice(0,n).map(day=>[day,1]))})
 const rows=[active(0),active(2),active(3),active(9),active(12),active(24),
  {...active(8),schedule:{period:4}},{...active(5),type:'base'}]
 const input=days.map(day=>({day}))
 const result=ratioSchedules(rows,input,3)
 assert.deepEqual(result.map(x=>[x.key,x.schedule.period,x.schedule.anchor]),[[3,10,days[2]],[9,3,days[8]],[12,3,days[11]],[24,1,days[23]]])
 assert.ok(result.every(x=>validSchedule(x.schedule)))
 assert.equal(rows[2].schedule,undefined)
 for(const n of [0,1.2,'',-1])assert.deepEqual(ratioSchedules(rows,input,n),[])
})
test('跳过排除日，按次数处理一天多收，基准日取最后有效到访',()=>{
 const input=days.slice(0,3).reverse().map(day=>({day,status:day===days[2]?'排除':''}))
 const row={type:'collect',key:'x',counts:{[days[0]]:2,[days[1]]:2,[days[2]]:10}}
 const [x]=ratioSchedules([row],input,4)
 assert.deepEqual(x.schedule,{mode:'interval',period:1,count:2,anchor:days[1],weekdays:[]})
 assert.deepEqual(ratioSchedules([row],input,5),[])
})
