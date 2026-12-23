import test from 'node:test'
import assert from 'node:assert/strict'
import {optimize} from '../src/workRouteOptimize.js'

// 04:24 抵达汇景苑，三处均需等到 04:45。先走另外两个点再回小区多走 1 公里。
function scenario(){
 const slots=['苑A','苑B','苑C','西六路','御澜庭'].map((key,i)=>({
  key,n:1,trip:1,minutes:i<3?2:10,daily:true,days:[true,true],
  rule:i<3?{allowTimeBegin:'04:45:00',barredTimeBegin:'00:00:00',barredTimeEnd:'04:44:59'}:{}
 }))
 const draft={slots,base:{key:'车队'},dump:{key:'卸料',minutes:0},departure:4*60+20,calendar:['2026-12-24','2026-12-25']}
 const keys=['车队',...slots.map(s=>s.key),'卸料']
 const matrix={}
 for(const a of keys){
  matrix[a]={}
  for(const b of keys)matrix[a][b]={meters:10000,seconds:900}
 }
 for(let i=0;i<keys.length;i++){
  matrix[keys[i]][keys[(i+1)%keys.length]]={meters:500,seconds:i?60:240}
 }
 matrix['车队']['西六路']={meters:1000,seconds:240}
 matrix['御澜庭']['苑A']={meters:1000,seconds:120}
 matrix['苑C']['卸料']={meters:500,seconds:60}
 return {draft,matrix}
}
test('连续收运段能整体前挪，消除每天 21 分钟的准入等待',()=>{
 const {draft,matrix}=scenario()
 const p=optimize(draft,matrix)
 assert.equal(p.baseline.wait,2*21*60)
 assert.deepEqual(p.order,[3,4,0,1,2])
 assert.equal(p.optimized.wait,0)
 assert.equal(p.optimized.issues,0)
 assert.ok(p.optimized.distance>p.baseline.distance)
 assert.ok(p.optimized.days[0].seconds<p.baseline.days[0].seconds)
})
test('强制首站不能越过，保留确实无法消除的等待',()=>{
 const {draft,matrix}=scenario()
 draft.slots[0].rule.order='first'
 const p=optimize(draft,matrix)
 assert.equal(p.order[0],0)
 assert.equal(p.optimized.issues,0)
 assert.equal(p.optimized.wait,2*21*60)
})
test('不以耗时更长的绕行替换等待',()=>{
 const {draft,matrix}=scenario()
 matrix['车队']['西六路'].seconds=40*60
 const p=optimize(draft,matrix)
 assert.deepEqual(p.order,p.original)
})
