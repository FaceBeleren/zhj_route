import {validPoint} from './parkingOwnership.js'

export function actualDays(work, visits, car) {
 const days = work.days.map(({day,status})=>({day,status,items:[]}))
 const index = new Map(days.map(d=>[d.day,d]))
 for(const v of visits){
  const d=index.get(v.day)
  if(d && !d.status && v.car===car)d.items.push(v)
 }
 return days
}

export function actualRoute(items) {
 const trips=new Map(), markers=[]
 const ordered=[...items].sort((a,b)=>a.start-b.start || a.order-b.order)
 for(const v of ordered){
  if(!trips.has(v.trip))trips.set(v.trip,[])
  const id=String(markers.length+1)
  trips.get(v.trip).push({...v,id})
  // 与每日作业还原一致，使用本次访问的首条停车坐标。
  const p=v.events[0]
  markers.push({id,trip:v.trip,title:v.name,name:v.name,longitude:p?.longitude,latitude:p?.latitude,
   color:v.type==='collect'?'#195fb8':'#c65b06'})
 }
 return {
  trips:[...trips].map(([number,items])=>({number,items,count:items.filter(v=>v.type==='collect').length})),
  count:ordered.filter(v=>v.type==='collect').length,
  hasDump:ordered.some(v=>['station','disposal'].includes(v.type)),
  markers:markers.every(validPoint)?markers:[],
  links:markers.slice(1).map((g,i)=>({p:markers[i],g}))
 }
}
