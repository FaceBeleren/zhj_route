import {rulesFrom} from './workRules.js'
import {validSchedule} from './workSchedule.js'
import {meters} from './parkingOwnership.js'

export function fillCapacity(point,settings,points){
 if(settings.type!=='collect'||settings.capacity!=null)return
 const count=point.parent.startsWith('@')?1:points.filter(p=>p.parent===point.parent).length
 const registered=point.parentBins?.reduce((sum,b)=>sum+b.liter*b.count,0)||0
 settings.capacity=(registered||660*6)/count
 settings.capacitySource=(registered?'沿用岗位':'默认 660L × 6')+(count>1?'，按同组位置平分':'')
}

export function changes(points,ids,field,value){
 const rows=[]
 for(const p of points){
  if(!ids.includes(p.id))continue
  const s=JSON.parse(JSON.stringify(p.settings))
  if(field==='type'){
   s.type=value
   fillCapacity(p,s,points)
  }else if(field==='capacity'||field==='schedule'){
   if(s.type!=='collect')throw Error('桶数和频次仅适用于收运点，请先筛选收运点。')
   if(field==='schedule'){
    if(!validSchedule(value))throw Error('请填写有效频次及基准日期或星期')
    s.schedule=value
   }else{
    if(!(value.liter>0&&Number.isInteger(value.count)&&value.count>0))throw Error('请填写桶规格与数量')
    s.capacity=value.liter*value.count
    s.capacitySource='人工调整 '+value.liter+'L × '+value.count
    s.bins=[value]
   }
  }else{
   const keys=field==='time'?['allowTimeBegin','allowTimeEnd']:['tripMode','trip']
   s.rules??=rulesFrom()
   for(const k of keys)s.rules[k]=value[k]
  }
  if(JSON.stringify(s)!==JSON.stringify(p.settings))rows.push({id:p.id,revision:p.revision,settings:s})
 }
 return rows
}

export function newPositions(candidates,points){
 const seen=new Set(points.flatMap(p=>p.eventIds))
 return candidates.map((p,i)=>({...p,i})).filter(p=>p.eventIds.length&&!p.eventIds.some(id=>seen.has(id))&&
   !points.some(q=>meters(p.settings,q.settings)<= (q.settings.type==='skip'?Math.min(15,q.settings.radius):q.settings.radius)))
}
