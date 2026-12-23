import {meters} from './parkingOwnership.js'
const coord=p=>[+p.longitude,+p.latitude].join(',')
const edgeId=(a,b)=>'bd09-v1:'+coord(a)+'>'+coord(b)
export function pairs({slots,base,dump}){
 const result=new Map()
 function add(a,b){result.set(JSON.stringify([a.key,b.key]),[a,b])}
 add(dump,base)
 for(const p of slots){
  add(base,p);add(p,dump);add(dump,p)
  for(const q of slots)if(p.trip===q.trip&&p.days.some((v,i)=>v&&q.days[i]))add(p,q)
 }
 return [...result.values()]
}
function cache(){
 return new Promise((resolve,reject)=>{
  const request=indexedDB.open('work-road-od-v1',1)
  request.onupgradeneeded=()=>request.result.createObjectStore('costs')
  request.onerror=()=>reject(request.error)
  request.onsuccess=()=>{
   const db=request.result
   resolve({close:()=>db.close(),read:()=>new Promise((done,fail)=>{
    const q=db.transaction('costs').objectStore('costs').getAll()
    q.onsuccess=()=>done(new Map(q.result.map(x=>[x.id,x])))
    q.onerror=()=>fail(q.error)
   }),save:x=>new Promise((done,fail)=>{
    const t=db.transaction('costs','readwrite')
    t.objectStore('costs').put(x,x.id)
    t.oncomplete=()=>done()
    t.onabort=()=>fail(t.error)
   })})
  }
 })
}
// 不发送设施编号，避免占用正式岗位点的道路缓存。两个方向分别查询。
export async function costs(draft,api,signal,progress=()=>{},openCache=cache){
 const road=draft.options.road,all=pairs(draft),matrix={}
 const db=road?await openCache():null
 try{
  const saved=db?await db.read():new Map()
  let online=0,finished=0
  for(const [a,b] of all){
   signal?.throwIfAborted()
   const id=edgeId(a,b)
   const length=meters(a,b)
   let cost={meters:length,seconds:length*3.6/draft.speed}
   if(road&&length>0){
    cost=saved.get(id)
    if(!cost){
     const r=await api('/api/route-map/preview',{method:'POST',headers:{'Content-Type':'application/json'},signal,
      body:JSON.stringify({fromLongitude:a.longitude,fromLatitude:a.latitude,toLongitude:b.longitude,toLatitude:b.latitude})})
     if(!r.pathSource?.startsWith('BAIDU')||!Number.isFinite(r.distanceMeters)||r.distanceMeters<=0||!Number.isFinite(r.durationSeconds)||r.durationSeconds<=0)
      throw Error(a.name+' → '+b.name+' 未取得百度道路距离或耗时，已停止。已缓存的路段下次可复用。')
     cost={id,meters:r.distanceMeters,seconds:r.durationSeconds}
     saved.set(id,cost)
     await db.save(cost)
     online++
    }
   }
   matrix[a.key]??={}
   matrix[a.key][b.key]=cost
   progress(++finished,all.length,online)
  }
  return matrix
 }finally{db?.close()}
}
