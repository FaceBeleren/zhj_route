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

test('辅助作业按日期穿插，不改变收运主干、异常日和顺序种数',()=>{
 const types={F:'fuel',W:'wash',B:'base',D:'disposal',S:'station',X:'other'}
 const visits=rows(i=>i===0?'CDK':i%2?'BKDFCWX':'KSC').map(v=>types[v.key]?{...v,type:types[v.key],tripKnown:undefined}:v)
 const plain=routePattern(visits,days,{car:'甲'})
 const t=routePattern(visits,days,{car:'甲',showFacilities:true})
 for(const k of ['days','variantCount','trunk','exceptions'])assert.deepEqual(t[k],plain[k])
 assert.deepEqual(t.exceptions,[days[0]])
 const sequence=d=>t.routes.get(d).map(id=>t.nodes.get(id).name).join('')
 assert.equal(sequence(days[0]),'CDK')
 assert.equal(sequence(days[1]),'BKDFCW')
 assert.equal(sequence(days[2]),'KSC')
 for(const d of t.days){
   assert.deepEqual(t.segments.flatMap(s=>s.anchor?[s.anchor]:s.variants.find(v=>v.days.includes(d)).ids),t.routes.get(d))
 }
})
test('分趟保留卸料、洗车，只有辅助作业的日期不纳入',()=>{
 const visits=rows(i=>i?'KDDCW':'D').map(v=>({...v,trip:v.order>=3?2:1,
   type:({D:'disposal',W:'wash'})[v.key]||'collect',tripKnown:['K','C'].includes(v.key)}))
 for(const trip of [1,2]){
   const t=routePattern(visits,days,{car:'甲',showFacilities:true,trip,detail:true})
   assert.equal(t.days.length,28)
   assert.equal(t.routes.get(days[1]).map(id=>t.nodes.get(id).name).join(''),trip===1?'KDD':'CW')
 }
})

test('前移、跨趟后移和缺站在同一棵树中逐日还原，区别真正的重复到访',()=>{
 const routes=['DABCE','ABCD','ACBDE','ABDCDE','DCE','ABCE']
 const visits=rows(i=>routes[i]||'ABCDE')
 const tree=routePattern(visits,days,{car:'甲',minSupport:.7})
 assert.deepEqual(tree.trunk.map(id=>tree.nodes.get(id).name),[...'ABCDE'])
 const id=tree.trunk[3]
 assert.equal(tree.nodes.get(id).positions>1,true)
 assert.ok(tree.segments[0].variants.some(v=>v.ids.includes(id)&&v.days.includes(days[0])))
 const skip=tree.segments.find(s=>s.slot===id).variants.find(v=>!v.ids.length)
 assert.ok(skip.days.includes(days[0]) && skip.days.includes(days[5]))
 for(const [i,d] of days.entries()){
   const ids=tree.segments.flatMap(s=>{
     if(s.anchor)return [s.anchor]
     const matches=s.variants.filter(v=>v.days.includes(d))
     assert.equal(matches.length,1)
     return matches[0].ids
   })
   assert.deepEqual(ids,tree.routes.get(d))
   assert.equal(ids.map(id=>tree.nodes.get(id).name).join(''),routes[i]||'ABCDE')
 }
 assert.equal(tree.nodes.get(tree.routes.get(days[3])[4]).nth,2)
})
