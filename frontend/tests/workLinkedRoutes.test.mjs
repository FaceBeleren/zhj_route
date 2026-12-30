import test from 'node:test'
import assert from 'node:assert/strict'
import {linkedDays,dayLegs,eligiblePoints,hint,simulate} from '../src/workLinkedRoutes.js'

const pt=(id,n)=>({id,key:id,latitude:36,longitude:118+n/1000,minutes:1,name:id,rule:{},n:1,trip:1})
const slots=['主线','工业园','石榴苑','同日','部分'].map(pt)
const days=[[0,1,3,4],[0,1,3],[0,2,4],[0,2]].map((seq,i)=>({
 variant:i===3?2:1,day:'2027-01-0'+(i+1),meters:1000+i*200,
 stops:[...seq,6,5].map(index=>({index,trip:1}))
}))
const draft={slots,base:{key:'车队',latitude:36,longitude:117.99},dump:{key:'处理厂',latitude:36,longitude:118.1,minutes:5},speed:25,departure:240,options:{road:false}}
test('联动按日期求交集，区分同收、互斥、部分重叠和走法',()=>{
 const r=ids=>linkedDays(days,slots,'AB',ids)
 const current=r(['工业园'])
 assert.equal(current.relation('同日'),'all')
 assert.equal(current.relation('石榴苑'),'none')
 assert.equal(current.relation('部分'),'some')
 assert.equal(current.mean,1100)
 assert.deepEqual(r(['工业园','部分']).matches,[days[0]])
 assert.equal(r(['工业园','石榴苑']).matches.length,0)
 assert.deepEqual(linkedDays(days,slots,'B',['石榴苑']).matches,[days[3]])
 assert.equal(r(['未纳入']).mean,null)
})
test('灰线只给有坐标的收运点建议位置，遵守指定趟次和首收',()=>{
 const rows=[{...pt('低频',4),type:'collect'},{...pt('未知',3),type:'unknown'}]
 const points=eligiblePoints(rows.map(p=>({...p,located:true})),rows)
 assert.equal(points.length,1)
 const legs=dayLegs(days[0],draft)
 const p=points[0]
 assert.equal(p.frequency,'临时加收')
 assert.equal(hint({...p,rule:{order:'first'}},legs).from.key,'车队')
 assert.equal(hint({...p,rule:{tripMode:'fixed',trip:2}},legs),undefined)
})
test('组合试算保留当天顺序，按同一矩阵算新增里程，不写入原计划',async()=>{
 const before=JSON.stringify({days,draft})
 const p={...pt('临时',5),kind:'按需'}
 const api=async(path,o)=>{
  assert.match(path,/cached/)
  return JSON.parse(o.body).map(()=>({meters:120,seconds:10}))
 }
 const r=await simulate({...draft,options:{road:true}},days[1],[slots[1],slots[2],p],api,new AbortController().signal)
 assert.deepEqual(r.visits.filter(x=>!x.added).map(p=>p.id),['主线','工业园','同日'])
 assert.equal(r.visits.filter(x=>x.added).length,2)
 assert.equal(r.delta,240)
 assert.equal(r.visits.every(p=>p.trip===1),true)
 assert.equal(JSON.stringify({days,draft}),before)
 await assert.rejects(simulate(draft,days[1],[slots[1]],api,new AbortController().signal),/已安排/)
})
