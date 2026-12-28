import {actualDays} from './workActualRoute.js'
import {assignTrips,unloading} from './workAnalysis.js'
import {defaults} from './workRouteDraft.js'
import {validPoint,meters} from './parkingOwnership.js'
import {parkingDay} from './parkingTimeline.js'
import {samplesOf} from './workGpsPlayback.js'
import {gpsMileage} from './workGpsMileage.js'

import {edgeCosts} from './workRoadCosts.js'

const hour=3600000
export const circuitRule='从车队出发，末趟卸料后返回车队。缺失的首末站按所选场站补齐，仅用于道路测算。GPS 在首站前 3 小时、尾站后 4 小时内核实出车和首次回场（150 米），缺失的末趟卸料需在回场前经过处理厂附近（300 米）。未核实则不计全天 GPS。'
export function circuitOptions(work,stats){
 const result=defaults(work,stats)
 const saved=work.tripPlan?.options
 for(const field of ['base','dump','departure'])if(saved?.[field])result[field]=saved[field]
 return result
}

// 只扩展比较用的副本，保留所有历史访问和原始事件。补站时间不冒充 GPS 到访时间。
export function circuitDays(work,stats,car,options=circuitOptions(work,stats)){
 const base=stats.rows.find(r=>r.key===options.base&&r.type==='base')
 const dump=stats.rows.find(r=>r.key===options.dump&&unloading(r))
 return actualDays(work,stats.visits,car).map(day=>{
  if(day.status||!day.items.some(v=>v.type==='collect'))return day
  if(!base||!dump||!validPoint(base)||!validPoint(dump))return {...day,error:'请选择有坐标的车队和卸料点'}
  const items=day.items.map(v=>({...v}))
  const make=(p,t,role)=>({key:p.key,name:p.name,type:p.type,car,day:day.day,
   start:t,end:t+(role==='卸料'?Math.max(0,p.minutes||0)*60000:0),synthetic:role,events:[p]})
  const first=items[0]
  const last=items.at(-1)
  const from=items.find(v=>v.type!=='base')
  const to=items.slice().reverse().find(v=>v.type!=='base')
  const lastCollect=items.filter(v=>v.type==='collect').at(-1)
  const tail=items.slice(items.indexOf(lastCollect)+1)
  const recorded=tail.some(unloading)
  if(first.type!=='base'){
   const start=Date.parse(day.day+'T'+(options.departure||'04:00')+':00+08:00')
   items.unshift(make(base,Math.min(start,first.start),'出车'))
  }
  const home=last.type==='base'?items.pop():null
  if(!recorded)items.push(make(dump,items.at(-1).end,'卸料'))
  items.push(home||make(base,items.at(-1).end,'回场'))
  assignTrips(items)
  items.forEach((v,i)=>{v.order=i+1})
  const firstBase=stats.rows.find(r=>r.key===items[0].key)
  const lastBase=stats.rows.find(r=>r.key===items.at(-1).key)
  const point=p=>({longitude:p?.longitude,latitude:p?.latitude})
  return {...day,items,circuit:{from:from.start,to:to.end,first:point(firstBase),last:point(lastBase),
   dump:point(dump),recorded,lastCollect:lastCollect.end,added:items.filter(v=>v.synthetic).map(v=>v.synthetic)}}
 })
}

// 只核对当前班次前后有限时间内的轨迹。首次回场即结束，不借用下一班次的卸料。
export async function circuitGps(c,load,api,signal,openCache,repairStart=false){
 const start=c.from-3*hour,end=c.to+4*hour
 const points=[]
 for(let day=Date.parse(parkingDay(start));day<=Date.parse(parkingDay(end));day+=86400000){
  const key=new Date(day).toISOString().slice(0,10)
  try{points.push(...(await load(key)).points)}
  catch(e){signal.throwIfAborted();if(key>=parkingDay(c.from)&&key<=parkingDay(c.to))throw e}
 }
 const samples=samplesOf(points).filter(p=>p.time>=start&&p.time<=end)
 const a=samples.filter(p=>p.time<=c.from&&meters(p,c.first)<=150).at(-1)
 const b=samples.find(p=>p.time>=c.to&&meters(p,c.last)<=150)
 const hit=c.recorded||samples.some(p=>p.time>=c.lastCollect&&p.time<=(b?.time??end)&&meters(p,c.dump)<=300)
 const coverage={gpsStart:a?.time,gpsEnd:b?.time,dumpVerified:hit}
 if(repairStart){
  if(a||!b||!hit)throw Error('定位或卸料记录已变化，请重新计算当天里程')
  const first=samples[0]
  if(!first||first.time>c.from)throw Error('首个作业点之前没有有效定位，不能只补出车段')
  const rest=await gpsMileage(points,first.time,b.time,api,signal,openCache)
  if(!Number.isFinite(rest.gps))throw Error(rest.note||'其余 GPS 不完整')
  const from={...c.first,key:'tmp:gps:base',name:'车队'}
  const to={...first,key:'tmp:gps:'+first.time,name:'首条 GPS'}
  const roads=await edgeCosts([[from,to]],true,1,api,signal,()=>{},openCache)
  const distance=roads[from.key]?.[to.key]?.meters
  if(!Number.isFinite(distance)||distance<=0)throw Error('未取得出车段道路距离')
  return {...coverage,...rest,gps:rest.gps+distance,gpsAdded:rest.gpsAdded+distance,gpsGaps:rest.gpsGaps+1,
   startRepair:{first,distance},note:['人工核实出车段，百度补算 '+(distance/1000).toFixed(3)+' km',rest.note].filter(Boolean).join(' · ')}
 }
 if(!a||!b)return {...coverage,gps:null,note:'未识别'+(!a?'出车':'回场')+'定位，仅比较道路里程'}
 if(!hit)return {...coverage,gps:null,note:'回场前未核实末趟卸料，按指定场站测算道路'}
 return {...coverage,...await gpsMileage(points,a.time,b.time,api,signal,openCache)}
}

// 以车辆、作业日和本次作业边界隔离确认结果，原始计算结果保留，撤销时直接恢复。
export function reviewStarts(rows,history,car,repairs={}){
 const circuits=new Map(history.map(d=>[d.day,d.circuit]))
 const reviews=[]
 for(const row of rows){
  const r='result' in row?row.result:row
  const c=circuits.get(row.day)
  if(!c||!r||r.gpsStart||!r.gpsEnd||!r.dumpVerified||Number.isFinite(r.gps)||
    !Number.isFinite(r.before??r.actual)||!Number.isFinite(r.after??r.optimized))continue
  const id=car+'|'+row.day
  const key=JSON.stringify([c.from,c.to,c.first,c.last,c.dump,c.lastCollect,c.recorded,r.gpsEnd])
  const saved=repairs[id]
  const patch=saved?.key===key?saved.patch:null
  reviews.push({id,key,day:row.day,car,circuit:c,end:r.gpsEnd,patch})
 }
 return reviews
}

export function reviewedRows(rows,reviews){
 const patches=new Map(reviews.filter(r=>r.patch).map(r=>[r.day,r.patch]))
 return rows.map(row=>{
  const patch=patches.get(row.day)
  if(!patch)return row
  return row.result?{...row,result:{...row.result,...patch}}:{...row,...patch}
 })
}
