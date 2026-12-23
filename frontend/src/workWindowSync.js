const fields=['allowTimeBegin','allowTimeEnd','barredTimeBegin','barredTimeEnd','finish']
const times=r=>Object.fromEntries(fields.map(k=>[k,r?.[k]||'']))
function label(t){
 return [t.allowTimeBegin||t.allowTimeEnd?'准入 '+(t.allowTimeBegin||'不限')+'–'+(t.allowTimeEnd||'不限'):'',
 t.barredTimeBegin&&t.barredTimeEnd?'禁入 '+t.barredTimeBegin+'–'+t.barredTimeEnd:'',
 t.finish?'完成 ≤ '+t.finish:''].filter(Boolean).join('，')||'不限'
}
export function windowChanges(work,library){
 if(!library||library.id!==work.libraryId)return []
 const points=new Map(library.points.map(p=>[p.id,p]))
 const changes=[]
 for(const local of work.points){
  const remote=points.get(local.libraryPointId)
  if(!remote?.settings.rules||local.type!=='collect'||remote.settings.type!=='collect')continue
  if(remote.revision<=Math.max(local.libraryRevision||0,local.windowRevision||0))continue
  const current=times(local.rules),latest=times(remote.settings.rules)
  if(fields.every(k=>current[k]===latest[k]))continue
  changes.push({local,latest,revision:remote.revision,from:label(current),to:label(latest)})
 }
 return changes
}
export function applyWindows(changes){
 for(const {local,latest,revision} of changes){
  local.rules={...local.rules,...latest}
  // 只同步时间窗，不提升整条记录的版本，避免把其他库字段当作已同步。
  local.windowRevision=revision
 }
}
