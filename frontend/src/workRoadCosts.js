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
// 临时分析的位置标识可能包含长事件编号。道路缓存本身按有向坐标查找。
const pointId=p=>p.key?.startsWith('tmp:')?undefined:p.key?.replace(/^facility:work:/,'')
const pairData=(a,b)=>({
 fromPointId:pointId(a),toPointId:pointId(b),
 fromLongitude:a.longitude,fromLatitude:a.latitude,toLongitude:b.longitude,toLatitude:b.latitude
})
const post=(api,endpoint,data,signal,geometry)=>api('/api/work-od/'+endpoint+'?geometry='+geometry,{
 method:'POST',headers:{'Content-Type':'application/json'},signal,body:JSON.stringify(data)
})
async function lookup(edges,api,signal,geometry,progress=()=>{}){
 const found=new Map(),batch=geometry?40:400
 let cursor=0,read=0
 async function load(){
  while(cursor<edges.length){
   signal?.throwIfAborted()
   const group=edges.slice(cursor,cursor+batch)
   cursor+=batch
   const rows=await post(api,'cached',group.map(([a,b])=>pairData(a,b)),signal,geometry)
   if(!Array.isArray(rows)||rows.length!==group.length)throw Error('数据库道路缓存响应不完整')
   rows.forEach((r,j)=>{if(r)found.set(edgeId(...group[j]),r)})
   read+=group.length
   progress(read,edges.length,0)
  }
 }
 await Promise.all(Array.from({length:geometry?1:3},load))
 return found
}
const validCost=r=>Number.isFinite(r?.meters)&&r.meters>0&&Number.isFinite(r.seconds)&&r.seconds>0


// 不把浏览器旧版的纯距离当成带折线的共享道路。相同坐标的同向点对只提交一次。
export async function prepareRoads(edges,api,signal,notify){
 const unique=new Map()
 for(const [a,b] of edges)if(coord(a)!==coord(b))unique.set(edgeId(a,b),pairData(a,b))
 if(!unique.size)return
 let job=await post(api,'jobs',[...unique.values()],signal,false)
 const start=Date.now(),base=job.done
 while(true){
  signal?.throwIfAborted()
  const remaining=job.total-job.reused-job.done-job.failed
  const eta=job.done>base?Math.ceil(remaining*(Date.now()-start)/(job.done-base)/1000):null
  notify({...job,remaining,eta})
  if(job.state==='error')throw Error('道路准备中断，已保存成功的点对。请检查百度服务后重新启动。')
  if(job.state==='done'||job.state==='partial')return job
  if(!['paused','running'].includes(job.state))throw Error('无法取得道路任务状态')
  await new Promise(resolve=>setTimeout(resolve,1100))
  signal?.throwIfAborted()
  job=await api('/api/work-od/jobs/'+job.id,{signal})
 }
}

// 新点对由后端写入独立的道路表。浏览器旧版只有距离和耗时，缺图时按执行日补全。
export async function costs(draft,api,signal,progress=()=>{},openCache=cache,onJob){
 return edgeCosts(pairs(draft),draft.options.road,draft.speed,api,signal,progress,openCache,false,onJob)
}

export async function edgeCosts(all,road,speed,api,signal,progress=()=>{},openCache=cache,allowMissing=false,onJob){
 const matrix={}
 const unique=road&&onJob?[...new Map(all.filter(([a,b])=>coord(a)!==coord(b)).map(edge=>[edgeId(...edge),edge])).values()]:all
 const saved=road?await lookup(unique,api,signal,false,onJob?progress:undefined):new Map()
 if(road&&onJob){
  const missing=unique.filter(edge=>!validCost(saved.get(edgeId(...edge))))
  if(missing.length){
   // 全量坐标确定稳定任务 ID，断开后再次提交可接回正在运行或暂停的任务。
   const job=await prepareRoads(unique,api,signal,onJob)
   if(job?.failed&&!allowMissing)throw Error('部分道路获取失败，请重试')
   for(const [id,result] of await lookup(missing,api,signal,false))saved.set(id,result)
  }else{
   onJob({state:'done',total:unique.length,reused:unique.length,done:0,failed:0,remaining:0})
  }
 }
 let legacy=new Map()
 if(road&&(!onJob||saved.size<unique.length)){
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
    if(onJob&&allowMissing){progress(++finished,all.length,online);continue}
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
 return loadLegs(edges,api,signal,progress)
}

// 总览可以包含多条不连续的支线，不能按上段终点推导下段起点。
export function overviewRoads(legs,api,signal,progress=()=>{}){
 const edges=legs.map(({from,to,trip},i)=>[from,to,trip,i]).filter(([a,b])=>coord(a)!==coord(b))
 return loadLegs(edges,api,signal,progress)
}
async function loadLegs(edges,api,signal,progress){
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
