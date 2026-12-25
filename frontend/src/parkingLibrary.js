// 目录与快照分开，打开选择框时无需反序列化所有历史停车明细。
function transaction(mode, operation, library='parking-ownership-v1') {
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open(library,1)
    request.onupgradeneeded=()=>{
      request.result.createObjectStore('index')
      request.result.createObjectStore('snapshots')
    }
    request.onerror=()=>reject(request.error)
    request.onsuccess=()=>{
      const db=request.result
      const tx=db.transaction(['index','snapshots'],mode)
      tx.onabort=()=>reject(tx.error || new Error('本地保存失败'))
      try {
        const result=operation(tx.objectStore('index'),tx.objectStore('snapshots'))
        tx.oncomplete=()=>resolve(result.result)
      } catch (e) {
        tx.abort()
        reject(e)
      } finally { db.close() }
    }
  })
}
const localPlans=()=>transaction('readonly',index=>index.getAll())
const localPlan=id=>transaction('readonly',(_,rows)=>rows.get(id))
const putPlan=(meta,snapshot)=>transaction('readwrite',(index,rows)=>{
  index.put(meta,meta.id)
  return rows.put(snapshot,meta.id)
})

// 作业版本与停车快照分别保存，避免旧页面将作业方案当成停车草稿。
const workLibrary='parking-work-v1'
const localWorks=()=>transaction('readonly',index=>index.getAll(),workLibrary)
const localWork=id=>transaction('readonly',(_,rows)=>rows.get(id),workLibrary)
const putWork=(meta,data)=>transaction('readwrite',(index,rows)=>{
  index.put(meta,meta.id)
  return rows.put(data,meta.id)
},workLibrary)

const root='/api/work-analyses/'
export const newId=()=>Date.now()+'-'+Array.from(crypto.getRandomValues(new Uint32Array(3)),n=>n.toString(36)).join('')
const stores={
 plan:{list:localPlans,read:localPlan,write:putPlan},
 work:{list:localWorks,read:localWork,write:putWork}
}
async function request(path,body){
 const res=await fetch(root+path,body?{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{})
 if(!res.ok)throw Error((await res.json().catch(()=>null))?.message||'共享分析库暂不可用 '+res.status)
 return res.json()
}
async function list(kind){
 const [local,remote]=await Promise.allSettled([stores[kind].list(),request(kind)])
 if(remote.status==='rejected'&&local.status==='rejected')throw remote.reason
 const rows=new Map((local.value||[]).map(m=>[m.id,{...m,local:true}]))
 for(const m of remote.value||[])if(!(rows.get(m.id)?.time>m.time))rows.set(m.id,m)
 return [...rows.values()]
}
async function get(kind,id){
 const local=await stores[kind].read(id).catch(()=>null)
 if(local&&!id.startsWith('auto-'))return local
 try{
  const remote=await request(kind+'/'+encodeURIComponent(id))
  return local?.meta.time>remote.meta.time?local:remote
 }catch(e){if(local)return local; throw e}
}
async function put(kind,meta,data){
 const [local,remote]=await Promise.allSettled([stores[kind].write(meta,data),request(kind+'/'+meta.id,data)])
 if(remote.status==='fulfilled')return '已保存到共享数据库'
 if(local.status==='fulfilled')return '仅保存在本机，可稍后迁移 · '+remote.reason.message
 throw remote.reason
}
export const listPlans=()=>list('plan')
export const readPlan=id=>get('plan',id)
export const storePlan=(meta,data)=>put('plan',meta,data)
export const listWork=()=>list('work')
export const readWork=id=>get('work',id)
export const saveWork=(meta,data)=>put('work',meta,data)

// 仅手动迁移本浏览器历史。原版本 ID 也用于关联停车结论和作业分析。
export async function migrateLocal(progress){
 let saved=0,skipped=0,failed=0
 for(const kind of ['plan','work']){
  const shared=new Map((await request(kind)).map(m=>[m.id,m.time]))
  for(const m of await stores[kind].list()){
   if(shared.get(m.id)>=m.time){skipped++;continue}
   try{
    const data=await stores[kind].read(m.id)
    if(!data)throw Error('快照不存在')
    await request(kind+'/'+m.id,{...data,meta:m})
    saved++
   }catch{failed++}
   progress('正在迁移 · 已保存 '+saved+' 份，失败 '+failed+' 份')
  }
 }
 return '迁移完成 · 新增 '+saved+' 份，已有 '+skipped+' 份，失败 '+failed+' 份。本机原件保留。'
}
