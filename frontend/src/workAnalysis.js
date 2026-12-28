import {inferCalendar} from './routePatterns.js'
import {restoreRules,rankVisits,tripStats} from './workRules.js'
import {parkingViewDay,parkingEventKey} from './parkingViews.js'
import {clockMinutes} from './parkingTimeline.js'

export const types={collect:'收运点',station:'中转站',disposal:'处置场',base:'车队 / 停车场',fuel:'加油站',wash:'清洗点',other:'其他停靠',unknown:'待确认'}
const dayMs=86400000
const dateAt=t=>new Date(t).toISOString().slice(0,10)
const sum=a=>a.reduce((s,v)=>s+v,0)
const mean=a=>a.length?sum(a)/a.length:null
const median=a=>{
  const b=[...a].sort((x,y)=>x-y)
  return b.length?(b[Math.floor(b.length/2)]+b[Math.floor((b.length-1)/2)])/2:null
}
export function typeOf(row,name){
  const type=({2:'station',4:'base',5:'disposal',6:'collect'})[row?.facilityType]
  if(type)return type
  for(const [pattern,value] of [[/清洗|洗车/,'wash'],[/加油站/,'fuel'],[/停车场|车队/,'base'],[/中转站|转运站/,'station'],[/处置场|处理厂/,'disposal']]){
    if(pattern.test(name))return value
  }
  return 'unknown'
}
export function buckets(info){
  return String(info || '').split(',').map(pair=>{
    const [liter,count]=pair.split('/').map(Number)
    return {liter,count}
  }).filter(b=>b.liter>0 && b.count>0)
}
export function prepareWork(plan,frequencies=[]){
  const {summary,source,ownership}=plan
  const result=source.task.result
  const params=result.parameters
  const target=ownership.cache[summary.targetId || (ownership.mode==='source'?params.routeId:ownership.job)]
  const rows=new Map(target.rows.map(r=>['facility:'+r.facilityId,r]))
  const config=new Map(frequencies.map(r=>['facility:'+r.facilityId,r]))
  const points=summary.points.map(({key,name,latitude,longitude,added})=>{
    const row=rows.get(key), f=config.get(row?.libraryPoint?.parent||key)
    const configured=f?.frequencyPeriod>0 && f.frequencyCollectCount!=null && f.frequencyCollectCount>=0?
      {period:+f.frequencyPeriod,count:+f.frequencyCollectCount,source:f.frequencySource,...(f.frequencyConfigChanged?{changed:true}:{})}:null
    if(row?.libraryPoint){
      const p=row.libraryPoint,s=p.settings
      return {key,name,latitude,longitude,added:p.added,type:s.type,libraryPointId:p.id,libraryParent:p.parent,
        bins:s.bins?.length?s.bins:s.capacity>0?[{liter:s.capacity,count:1}]:[],registered:p.registered,configured:f?configured:p.configured,manual:s.estimation?.manual??(s.estimation?null:p.manual),useConfig:s.estimation?.useConfig??p.useConfig,repeatVisits:s.repeatVisits??p.repeatVisits,
        registeredRules:p.registeredRules,rules:s.rules,minutes:s.minutes,schedule:s.schedule,savedSchedule:s.schedule,libraryRevision:p.revision}
    }
    const bins=buckets(row?.containerInfo)
    if(!bins.length && row?.estimatedVolumeLiter>0)bins.push({liter:+row.estimatedVolumeLiter,count:1})
    return {key,name,latitude,longitude,added,type:typeOf(row,name),bins,configured,manual:null,
      registered:row?.estimatedVolumeLiter || null}
  })
  const events=new Map([...result.events,...(result.excludedEvents || [])].map(e=>[parkingEventKey(e),e]))
  const records=[]
  const seen=new Set()
  for(const r of summary.records){
    if(seen.has(r.eventId))continue
    seen.add(r.eventId)
    const e=events.get(r.eventId)
    if(!e)throw Error('保存的结论缺少原始停车事件，请重新生成停车结论')
    records.push({...r,start:e.startTime,end:e.endTime,latitude:e.latitude,longitude:e.longitude,day:parkingViewDay(e,params)})
  }
  const days=[]
  const overnight=clockMinutes(params.dailyStart)>clockMinutes(params.dailyEnd)
  const removed=new Set(source.exclusions.map(r=>r.date))
  const coverage=result.coverage || []
  for(let t=Date.parse(params.startDate);t<=Date.parse(params.endDate);t+=dayMs){
    const day=dateAt(t),dates=overnight?[day,dateAt(t+dayMs)]:[day]
    const status=removed.has(day)?'已排除':dates.some(d=>coverage.some(r=>r.day===d && r.status==='FAILED'))?'查询失败':
      overnight && day===params.endDate?'夜班不完整':
      dates.some(d=>!coverage.some(r=>r.day===d && r.status==='SUCCESS'))?'缺少流水':''
    days.push({day,status})
  }
  // 查询首日的凌晨可能属于上一个未完整覆盖的班次。
  if(records.some(r=>r.day<params.startDate))days.unshift({day:dateAt(Date.parse(params.startDate)-dayMs),status:'夜班不完整'})
  return restoreRules({sourceId:summary.id,sourceName:summary.name,targetName:target.name,targetId:target.id,
    libraryId:target.libraryId,targetUnitId:target.unitId,coverage,exclusions:source.exclusions,
    params,points,days,records,mergeMinutes:15,boundaries:{},name:summary.name},plan)
}

export const unloading=v=>v.type==='station'||v.type==='disposal'
// 同一次卸料可能连续命中多个位置。卸料后至下一次收运间的加油、清洗归到下一趟。
export function assignTrips(items){
 let trip=1,loaded=false,after=-1
 for(let i=0;i<items.length;i++){
  const v=items[i]
  if(v.type==='collect'){
   if(after>=0){
    trip++
    for(let j=after;j<i;j++)items[j].trip=trip
    after=-1
   }
   loaded=true
  }else if(unloading(v)&&(loaded||after===i)){
   loaded=false
   after=i+1
  }
  v.trip=trip
 }
}

export function visitsFor(work){
  const points=new Map(work.points.map(p=>[p.key,p]))
  const sequences=new Map()
  for(const e of [...work.records].sort((a,b)=>a.start-b.start || a.end-b.end)){
    const id=e.day+'|'+e.carCode
    if(!sequences.has(id))sequences.set(id,[])
    sequences.get(id).push(e)
  }
  const visits=[]
  for(const list of sequences.values()){
    const offset=visits.length
    let previous=null,order=0
    for(const e of list){
      const p=points.get(e.parent)
      if(!p || (e.state && !['auto','manual'].includes(e.state))){previous=null;continue}
      const boundary=work.boundaries[e.eventId]
      if(previous?.key===p.key && boundary!=='split' &&
        (boundary==='join'||e.start-previous.end<=work.mergeMinutes*60000)){
        previous.stop+=Math.max(0,e.end-Math.max(previous.end,e.start))/60000
        previous.end=Math.max(previous.end,e.end)
        previous.events.push(e)
        continue
      }

      previous={key:p.key,name:p.name,type:p.type,day:e.day,car:e.carCode,trip:1,order:++order,
        start:e.start,end:e.end,stop:(e.end-e.start)/60000,events:[e]}
      visits.push(previous)
    }
    assignTrips(visits.slice(offset))
  }
  return visits.map(v=>({...v,span:(v.end-v.start)/60000}))
}

const gcd=(a,b)=>b?gcd(b,a%b):a
const ratio=(period,count)=>({period:period/gcd(period,count),count:count/gcd(period,count)})
export function frequency(days,counts){
  const active=days.filter(d=>counts[d])
  const count=sum(active.map(d=>counts[d]))
  // 查询失败或被排除的日期不能被当作已知的未收运日。
  const intervals=active.slice(1).map((d,i)=>({
    gap:(Date.parse(d)-Date.parse(active[i]))/dayMs,observed:days.indexOf(d)-days.indexOf(active[i])
  })).filter(x=>x.gap===x.observed).map(x=>x.gap)
  const history=days.length?ratio(days.length,count):null
  const metrics={calendar:inferCalendar(days,counts),history,count,active:active.length,meanGap:mean(intervals),medianGap:median(intervals),
    longest:intervals.length?Math.max(...intervals):null}
  const result=(adopted,pattern)=>({...metrics,adopted,pattern})
  if(active.length<2)return result(null,count?'仅一天':'无访问')
  const repeats=counts[active[0]]
  const consistent=active.every(d=>counts[d]===repeats)
  const span=(Date.parse(days.at(-1))-Date.parse(days[0]))/dayMs+1
  const complete=span===days.length
  const gap=intervals[0]
  if(consistent && complete && intervals.every(i=>i===gap) &&
     (active.length>=3 || active.length===days.length) &&
     days.indexOf(active[0])<gap && days.length-1-days.indexOf(active.at(-1))<gap){
    return result({period:gap,count:repeats},gap===1?'每日':'固定间隔')
  }
  if(complete && days.length>=14){
    const week=Array(7).fill(null)
    const regular=days.every(d=>{
      const k=new Date(d).getUTCDay(),n=counts[d] || 0
      week[k]??=n
      return week[k]===n
    })
    if(regular)return result({period:7,count:sum(week)},week.join()==='0,1,1,1,1,1,0'?'工作日':'每周固定')
  }
  const edge=Math.max(days.indexOf(active[0]),days.length-1-days.indexOf(active.at(-1)))
  if(!intervals.length || edge>Math.max(2,metrics.medianGap*2))return result(null,'覆盖不均')
  return result(history,'周期比例')
}

// 同一天的同一车辆内，按第几次访问区分重复点。各车的序位独立计算。
function typical(visits){
  const streams=new Map(),slots=new Map()
  for(const v of visits){
    const key=v.car+'|'+v.day
    if(!streams.has(key))streams.set(key,[])
    streams.get(key).push(v)
  }
  for(const stream of streams.values()){
    const times=new Map()
    stream.forEach((v,i)=>{
      const nth=(times.get(v.key)||0)+1
      times.set(v.key,nth)
      const slot=[v.car,v.key,nth].join('|')
      if(!slots.has(slot))slots.set(slot,{car:v.car,key:v.key,name:v.name,nth,ranks:[],arrivals:[]})
      const group=slots.get(slot)
      group.ranks.push(i/Math.max(1,stream.length-1))
      group.arrivals.push((v.start-Date.parse(v.day+'T00:00:00+08:00'))/60000)
    })
  }
  return [...slots.values()].map(g=>({car:g.car,key:g.key,name:g.name,nth:g.nth,
    support:g.ranks.length,rank:mean(g.ranks),arrival:median(g.arrivals)}))
    .sort((a,b)=>a.car.localeCompare(b.car)||a.rank-b.rank||a.arrival-b.arrival)
}
// 在同一岗位访问内拆出实际停车位置，保留车辆、作业日和原始事件。
function positionVisits(visits,points){
  const steps=[]
  let order=0
  for(const v of visits){
    if(v.order===1)order=0
    const p=points.get(v.key)
    const groups=new Map()
    for(const e of v.events){
      const id=v.type==='collect'?e.location:''
      if(!groups.has(id))groups.set(id,[])
      groups.get(id).push(e)
    }
    for(const [location,events] of groups){
      const start=events[0].start,end=Math.max(...events.map(e=>e.end))
      const alias=p.positionSettings?.[location]?.name
      const name=location?p.name+' · '+(alias || location):p.name
      steps.push({key:v.key,location,events,start,end,name,car:v.car,day:v.day,type:v.type,trip:v.trip,
        order:++order,parentOrder:v.order,parentVisitId:v.events[0].eventId,span:(end-start)/60000,
        stop:sum(events.map(e=>(e.end-e.start)/60000))})
    }
  }
  return steps
}

function timing(items){
  return {arrival:median(items.map(v=>(v.start-Date.parse(v.day+'T00:00:00+08:00'))/60000)),
    avgStop:mean(items.map(v=>v.stop)),trips:tripStats(items),unknownTrips:items.filter(v=>!v.tripKnown).length,
    conflicts:items.filter(v=>v.issues?.length).length}
}

function allocateLocations(visits,steps,days,volume,p){
  const locations=new Map()
  const parents=new Map(visits.map(v=>[v.events[0].eventId,v]))
  for(const step of steps){
    if(!step.location)continue
    if(!locations.has(step.location))locations.set(step.location,[])
    locations.get(step.location).push(step)
  }
  if(!locations.size)return []
  const share=volume?volume/locations.size:null
  for(const v of visits){v.firstLocations=[];v.estimate=share==null?null:0}
  return [...locations].map(([location,items])=>{
    const counts={}
    for(const step of items){
      const v=parents.get(step.parentVisitId)
      const include=!counts[step.day] || p.repeatVisits
      if(!counts[step.day])v.firstLocations.push(location)
      counts[step.day]=(counts[step.day]||0)+1
      step.estimate=share==null?null:include?share:0
      if(share && include)v.estimate+=share
    }
    const stats=frequency(days,counts)
    const estimatedCount=p.repeatVisits?stats.count:stats.active
    const settings=p.positionSettings?.[location]
    return {location,counts,...stats,...timing(items),volume:share,estimatedCount,
      name:settings?.name || '',rules:settings?.rules || p.rules,custom:!!settings?.rules,
      daily:share==null?null:share*estimatedCount/days.length}
  }).sort((a,b)=>b.active-a.active || a.location.localeCompare(b.location,'en',{numeric:true}))
}

export function analyzeWork(work){
  const visits=visitsFor(work),days=work.days.filter(d=>!d.status).map(d=>d.day)
  const valid=new Set(days),usable=visits.filter(v=>valid.has(v.day))
  const points=new Map(work.points.map(p=>[p.key,p]))
  const shiftStart=clockMinutes(work.params?.dailyStart)
  const steps=positionVisits(visits,points)
  const anchor=shiftStart==null?null:shiftStart*60
  rankVisits(visits,points,anchor)
  rankVisits(steps,points,anchor,new Map(visits.map(v=>[v.events[0].eventId,v])))
  const byStep=new Map(work.points.map(p=>[p.key,[]]))
  for(const step of steps)if(valid.has(step.day))byStep.get(step.key).push(step)
  const byPoint=new Map(work.points.map(p=>[p.key,[]]))
  for(const v of usable)byPoint.get(v.key).push(v)
  const rows=work.points.map(p=>{
    const items=byPoint.get(p.key),counts={}
    for(const v of items)counts[v.day]=(counts[v.day]||0)+1
    const stats=frequency(days,counts)
    const volume=sum(p.bins.map(b=>b.liter*b.count)) || null
    const locations=p.type==='collect'?allocateLocations(items,byStep.get(p.key),days,volume,p):[]
    // 等效频次仅用于容量估算，不替代岗位到访频次。旧记录没有聚类编号时沿用原口径。
    const equivalent=locations.length?ratio(days.length*locations.length,sum(locations.map(l=>l.estimatedCount))):null
    const automatic=equivalent || stats.adopted || (items.length?p.configured:null)
    const adopted=p.useConfig?p.configured:p.manual || automatic
    const daily=p.type==='collect' && volume && adopted?volume*adopted.count/adopted.period:null
    if(p.type==='collect' && !locations.length)for(const v of [...items,...byStep.get(p.key)])v.estimate=volume
    return {...p,counts,...stats,inferred:stats.adopted,adopted,volume,daily,locations,equivalent,automatic,
      origin:p.useConfig?'配置':p.manual?'人工':equivalent || stats.adopted?'历史':automatic?'配置':'待定',
      ...timing(items),avgSpan:mean(items.map(v=>v.span))}
  })
  const collecting=rows.filter(p=>p.type==='collect'),known=collecting.filter(p=>p.daily!=null)
  const total={days:days.length,points:collecting.length,missing:collecting.length-known.length,
    configured:known.filter(p=>p.origin==='配置').length,
    manual:known.filter(p=>p.origin==='人工').length,
    historical:known.filter(p=>p.origin==='历史').length,
    daily:known.length?sum(known.map(p=>p.daily)):null,
    visits:days.length?sum(collecting.map(p=>p.count))/days.length:null,
    minutes:days.length?sum(usable.map(v=>v.span))/days.length:null}
  return {rows,visits,steps,total,typical:typical(usable.filter(v=>v.type==='collect'))}
}
