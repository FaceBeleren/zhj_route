// 目录与快照分开，打开选择框时无需反序列化所有历史停车明细。
function transaction(mode, operation) {
  return new Promise((resolve,reject)=>{
    const request=indexedDB.open('parking-ownership-v1',1)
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
