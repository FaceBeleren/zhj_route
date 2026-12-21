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
export const listPlans=()=>transaction('readonly',index=>index.getAll())
export const readPlan=id=>transaction('readonly',(_,rows)=>rows.get(id))
export const storePlan=(meta,snapshot)=>transaction('readwrite',(index,rows)=>{
  index.put(meta,meta.id)
  return rows.put(snapshot,meta.id)
})

// 作业版本与停车快照分别保存，避免旧页面将作业方案当成停车草稿。
const workLibrary='parking-work-v1'
export const listWork=()=>transaction('readonly',index=>index.getAll(),workLibrary)
export const readWork=id=>transaction('readonly',(_,rows)=>rows.get(id),workLibrary)
export const saveWork=(meta,data)=>transaction('readwrite',(index,rows)=>{
  index.put(meta,meta.id)
  return rows.put(data,meta.id)
},workLibrary)
