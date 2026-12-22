import test from 'node:test'
import assert from 'node:assert/strict'
import {routePattern,inferCalendar} from '../src/routePatterns.js'
const days=Array.from({length:29},(_,i)=>new Date(Date.UTC(2026,10,23+i)).toISOString().slice(0,10))
const counts=dates=>Object.fromEntries(dates.map(d=>[d,1]))
function rows(fn){
 return days.flatMap((day,i)=>[...fn(i)].map((key,order)=>({day,key,order,name:key,car:'甲',tripKnown:true,trip:1,type:'collect'})))
}
test('交替、额外一次、漏访、缺失统计日按自然日期计算',()=>{
 for(const n of [2,3]){
  const active=days.filter((_,i)=>i%n===0)
  const c=inferCalendar(days.filter(d=>d!==days[6]),counts([...active.slice(1),days[1]]))
  assert.equal(c.period,n)
  assert.deepEqual(c.extra,[days[1]])
  assert.deepEqual(c.missing,[days[0]])
 }
 assert.equal(inferCalendar(days,counts([days[0],days[1],days[25]])),null)
 assert.equal(inferCalendar(days,{...counts(days),[days[2]]:2}).label,'每天1次')
})
test('每周三六优先于笼统比例，偶发挪到周四不改变主要规律',()=>{
 const c=counts(days.filter((d,i)=>[2,5].includes(i%7)))
 delete c[days[2]];c[days[3]]=1
 const a=inferCalendar(days,c)
 assert.deepEqual(a.weekdays,[3,6])
 assert.equal(a.errors,2)
})
test('两次分叉保留各自的真实日期，不拼出未发生的组合',()=>{
 const visits=rows(i=>i%2?'KACFD':'KBCHD')
 const t=routePattern(visits,days,{car:'甲'})
 assert.equal(t.variantCount,2)
 assert.deepEqual(t.trunk.map(id=>t.nodes.get(id).name),['K','C','D'])
 const gaps=t.segments.filter(s=>s.variants)
 assert.equal(gaps.length,2)
 assert.deepEqual(gaps[0].variants.map(v=>v.days.length),[15,14])
 for(const d of days){
   const recovered=t.segments.flatMap(s=>s.anchor?[s.anchor]:s.variants.find(v=>v.days.includes(d)).ids)
   assert.deepEqual(recovered,t.routes.get(d))
 }
})
test('穿插回访、跳过、无主干、倒序日、车辆和趟次隔离',()=>{
 const v=rows(i=>!i?'DKK':i%2?'KAKD':'KKD')
 const t=routePattern([...v,{...v[0],car:'乙'}],days,{car:'甲',trip:1})
 assert.deepEqual(t.exceptions,[days[0]])
 assert.equal(t.trunk.length,3)
 assert.ok(t.segments.some(s=>s.variants?.some(v=>!v.ids.length)))
 assert.equal(t.nodes.get(t.trunk[1]).nth,2)
 assert.equal(routePattern(v,days,{car:'甲',trip:2}).days.length,0)
 const w=routePattern(rows(i=>i%2?'AC':'BD'),days,{car:'甲'})
 assert.equal(w.trunk.length,0)
 assert.equal(w.segments[0].variants.length,2)
})
test('同一岗位下不同停车位置按粒度区分，并排除无效日与非收运',()=>{
 const visits=rows(i=>i%2?'KAD':'KBD').map(v=>({...v,location:v.key,key:['A','B'].includes(v.key)?'小区':v.key}))
 const t=routePattern(visits,days.slice(1),{car:'甲',detail:true})
 assert.equal(t.variantCount,2)
 assert.equal(t.days.length,28)
 assert.equal(routePattern(visits,days,{car:'甲'}).variantCount,1)
})
