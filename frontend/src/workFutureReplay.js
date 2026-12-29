import {compareDays,dailyPairs,dayInput} from './workDailyOptimize.js'
import {edgeCosts} from './workRoadCosts.js'
import {applyFuture} from './workFuture.js'

// 只读复用同一作业边界、约束和任务的逐日结果，不覆盖每日优化页。
export async function futureReplay(history,work,car,rows,draft,plan,api,signal,progress,onJob){
 const byKey=new Map(rows.map(p=>[p.key,p]))
 const days=history.filter(d=>!d.status).map(d=>{
  const input=dayInput(d,rows),saved=work.dayComparison?.[car+'|'+d.day]
  if(saved?.signature===JSON.stringify(input)&&Number.isFinite(saved.result?.after))input.result=saved.result
  return input
 })
 const missing=days.filter(d=>!d.error&&!d.result)
 if(missing.length)await compareDays(missing,work.params,car,api,signal,progress,(d,result)=>{d.result=result},undefined,onJob)
 const edges=dailyPairs(days)
 if(draft.options.free){
  const seen=new Set(edges.map(([a,b])=>JSON.stringify([a.key,b.key])))
  for(const d of days.filter(x=>!x.error)){
   for(const a of d.stops)for(const b of d.stops){
    const key=JSON.stringify([a.key,b.key])
    if(seen.has(key))continue
    seen.add(key);edges.push([a,b])
   }
  }
 }
 const matrix=await edgeCosts(edges,true,0,api,signal,(n,total)=>progress('回测道路 '+n+' / '+total),undefined,false,onJob)
 const report=[]
 for(const d of days){
  progress('回放实际任务 · '+d.day)
  await new Promise(resolve=>setTimeout(resolve,0))
  signal.throwIfAborted()
  const row={day:d.day,added:d.circuit?.added}
  report.push(row)
  if(d.error||d.result?.error){row.error=d.error||d.result.error;continue}
  const {before,after,order,originalLegs,optimizedLegs,issues,...gps}=d.result
  const stops=d.stops.map(p=>({...p,volume:byKey.get(p.key)?.volume}))
  try{
   const result=applyFuture(stops,draft,plan,matrix,gps.gpsStart)
   const distance=ids=>ids.slice(1).reduce((n,k,i)=>n+matrix[stops[ids[i]].key][stops[k].key].meters,0)
   Object.assign(row,gps,result,{actual:distance(stops.map((_,i)=>i)),daily:distance(order),
    dailyIssues:issues?.length||0,dailyOrder:order})
  }catch(e){row.error=e.message}
 }
 return report
}
