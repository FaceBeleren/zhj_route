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
   })})
  }
 })
}
const pairData=(a,b)=>({
 fromPointId:a.key?.replace(/^facility:work:/,''),toPointId:b.key?.replace(/^facility:work:/,''),
 fromLongitude:a.longitude,fromLatitude:a.latitude,toLongitude:b.longitude,toLatitude:b.latitude
})
const post=(api,endpoint,data,signal,geometry)=>api('/api/work-od/'+endpoint+'?geometry='+geometry,{
 method:'POST',headers:{'Content-Type':'application/json'},signal,body:JSON.stringify(data)
})
async function lookup(edges,api,signal,geometry){
 const found=new Map(),batch=geometry?40:400
 for(let i=0;i<edges.length;i+=batch){
  signal?.throwIfAborted()
  const group=edges.slice(i,i+batch)
  const rows=await post(api,'cached',group.map(([a,b])=>pairData(a,b)),signal,geometry)
  if(!Array.isArray(rows)||rows.length!==group.length)throw Error('数据库道路缓存响应不完整')
  rows.forEach((r,j)=>{if(r)found.set(edgeId(...group[j]),r)})
 }
 return found
}
const validCost=r=>Number.isFinite(r?.meters)&&r.meters>0&&Number.isFinite(r.seconds)&&r.seconds>0

// 新点对由后端写入独立的道路表。浏览器旧版只有距离和耗时，缺图时按执行日补全。
export async function costs(draft,api,signal,progress=()=>{},openCache=cache){
 return edgeCosts(pairs(draft),draft.options.road,draft.speed,api,signal,progress,openCache)
}

export async function edgeCosts(all,road,speed,api,signal,progress=()=>{},openCache=cache,allowMissing=false){
 const matrix={}
 const saved=road?await lookup(all,api,signal,false):new Map()
 let legacy=new Map()
 if(road){
  let db
  try{db=await openCache();legacy=await db.read()}catch{ /* 禁用浏览器存储时仍可查库 */ }
  finally{db?.close()}
 }
 let online=0,finished=0
 for(const [a,b] of all){
  signal?.throwIfAborted()
  const id=edgeId(a,b),length=meters(a,b)
  let cost={meters:length,seconds:length*3.6/speed}
  if(road&&length>0){
   cost=saved.get(id)||legacy.get(id)
   if(!validCost(cost)){
    try{
     cost=await post(api,'resolve',pairData(a,b),signal,false)
    }catch(e){
     signal?.throwIfAborted()
     if(!allowMissing)throw e
     progress(++finished,all.length,online)
     continue
    }
    if(!validCost(cost)&&allowMissing){progress(++finished,all.length,online);continue}
    if(!validCost(cost))throw Error(a.name+' → '+b.name+' 未取得百度道路距离或耗时，已停止。')
    saved.set(id,cost)
    online++
   }
  }
  matrix[a.key]??={}
  matrix[a.key][b.key]={meters:cost.meters,seconds:cost.seconds}
  progress(++finished,all.length,online)
 }
 return matrix
}

export async function dayRoads(markers,stops,api,signal,progress=()=>{}){
 const edges=markers.slice(1).map((b,i)=>[markers[i],b,stops[i].trip,i]).filter(([a,b])=>coord(a)!==coord(b))
 const found=await lookup(edges,api,signal,true)
 const lines=[],missing=[]
 let failures=0
 for(const [a,b,trip,index] of edges){
  signal.throwIfAborted()
  const id=edgeId(a,b)
  let r=found.get(id)
  if(!r&&failures<3){
   try{
    r=await post(api,'resolve',pairData(a,b),signal,true)
    signal.throwIfAborted()
    found.set(id,r)
    failures=0
   }catch(e){
    if(signal.aborted)throw e
    failures++
   }
  }
  if(!Array.isArray(r?.path)||r.path.length<2)missing.push(a.name+' → '+b.name)
  else lines.push({trip,index,path:r.path,meters:r.meters})
  progress(lines.length+missing.length,edges.length)
 }
 return {lines,missing}
}
