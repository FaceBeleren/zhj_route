import test from 'node:test'
import assert from 'node:assert/strict'
import {dayInput,dailyPairs,compareDays,dailySummary,optimizeDay} from '../src/workDailyOptimize.js'
const epoch=Date.parse('2026-12-01T04:00:00+08:00')
const rows=['base','A','B','C','dump','D','E'].map((key,i)=>({key,longitude:118+i*.001,latitude:36,rules:{}}))
function input(keys){
 let trip=1
 return dayInput({day:'2026-12-01',items:keys.split(' ').map((key,i)=>{
  const type=key==='dump'?'disposal':key==='base'?'base':'collect'
  const item={key,name:key,type,trip,start:epoch+i*90000,end:epoch+i*90000+30000,rank:i,size:keys.split(' ').length-2}
  if(type==='disposal')trip++
  return item
 })},rows)
}
function matrix(d){
 const m={}
 for(const [a,b] of dailyPairs([d])){
  const dist=Math.round(Math.abs(b.longitude-a.longitude)*100000)
  m[a.key]??={}
  m[a.key][b.key]={meters:dist,seconds:dist}
 }
 return m
}
test('以当天实际停靠为初解，固定首尾，保留重复访问、卸料和趟次',()=>{
 const d=input('base C A B C dump E D base')
 const r=optimizeDay(d.stops,matrix(d))
 assert.ok(r.after<r.before)
 assert.equal(r.order[0],0)
 assert.equal(r.order[5],5)
 assert.ok(r.order.indexOf(4)>r.order.indexOf(1)+1)
 assert.deepEqual(r.order.slice(1,5).sort(),[1,2,3,4])
 assert.equal(r.order.at(-1),8)
 assert.deepEqual([...r.order].sort((a,b)=>a-b),d.stops.map((_,i)=>i))
 assert.equal(r.after,r.optimizedLegs.reduce((a,b)=>a+b))
})
test('无改善保留原样，缺候选边可计算，缺原路线时不使用直线替代',()=>{
 const d=input('base A B C dump'),m=matrix(d)
 delete m.A.C
 const r=optimizeDay(d.stops,m)
 assert.equal(r.before,r.after)
 assert.equal(r.incomplete,true)
 delete m.B.C
 assert.throws(()=>optimizeDay(d.stops,m),/缺少百度/)
})
test('不以新增等待或违反固定顺序换里程',()=>{
 const d=input('base B A dump')
 d.stops[1].rule={order:'first'}
 assert.equal(optimizeDay(d.stops,matrix(d)).after,600)
 d.stops[1].rule={}
 d.stops[2].rule={allowTimeBegin:'04:04'}
 assert.equal(optimizeDay(d.stops,matrix(d)).after,600)
})
test('日与日相互独立，GPS 缺失不计为零，汇总排除未完成日',async()=>{
 const d=input('base B A dump'),second={...input('base A B dump'),day:'2026-12-02'}
 const results=[]
 const api=async(url,options)=>{
  if(url.includes('order-seeds'))return [[0,2,1,3]]
  if(url.includes('cached'))return JSON.parse(options.body).map(p=>({meters:Math.round(Math.abs(p.toLongitude-p.fromLongitude)*100000),seconds:30}))
  return {points:[]}
 }
 await compareDays([d,second],{},'car',api,new AbortController().signal,()=>{},(_,result)=>results.push({result}))
 const summary=dailySummary([...results,{result:{error:'失败'}},{}])
 assert.deepEqual(summary,{count:0,improved:0,before:null,after:null,saving:null,gps:null,gpsDays:0})
 assert.deepEqual(results[0].result.order,[0,2,1,3])
 assert.deepEqual(results[1].result.order,[0,1,2,3])
})
