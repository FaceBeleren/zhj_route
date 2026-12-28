import {types} from './workAnalysis.js'
import {rulesFrom,ruleText} from './workRules.js'
import {scheduleLabel} from './workSchedule.js'
import {validPoint} from './parkingOwnership.js'
import {newPositions} from './workPointBatch.js'

const clone=v=>JSON.parse(JSON.stringify(v))
export const post=body=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
export const root='/api/work-libraries'
export function settingsOf(p){
 return clone({name:p.name,type:p.type,bins:p.bins||[],schedule:p.schedule||null,
  rules:{...rulesFrom(),...p.rules},repeatVisits:!!p.repeatVisits,
  estimation:{manual:p.manual||null,useConfig:!!p.useConfig}})
}
export function markShared(points){
 const count=new Map()
 for(const p of points){
  const key=p.libraryParent||p.analysisParent
  if(key&&!key.startsWith('@'))count.set(key,(count.get(key)||0)+1)
 }
 for(const p of points)p.sharedConfig=(count.get(p.libraryParent||p.analysisParent)||0)>1
}

// 只展开未建库的岗位点。已匹配位置沿用稳定 ID、坐标和原有事件关联。
export async function workspace(work,api){
 const unlinked=work.points.filter(p=>!p.libraryPointId&&!p.analysisPosition)
 const originals=new Map(unlinked.map(p=>[p.key,p]))
 for(const p of work.points)if(p.libraryPointId&&!p.savedFields)p.savedFields=settingsOf(p)
 if(unlinked.length){
  const records=work.records.filter(r=>originals.has(r.parent)&&(!r.state||['manual','auto'].includes(r.state)))
  const visited=new Set(records.map(r=>r.parent))
  const points=unlinked.filter(p=>visited.has(p.key)||validPoint(p))
  const generated=await api(root+'/preview',post({points,records}))
  const ids=new Map(),split=[]
  for(const item of generated){
   const parent=originals.get(item.parent),s=item.settings
   const key='tmp:'+JSON.stringify([parent.key,item.location])
   const bins=parent.bins?.length&&item.allocation!=='按位置平分'?parent.bins:
    item.allocation==='默认 660L × 6'&&s.capacity===3960?[{liter:660,count:6}]:
    s.capacity>0?[{liter:s.capacity,count:1}]:[]
   split.push({...clone(parent),key,analysisPosition:true,analysisParent:parent.key,
    sourceParentName:parent.name,name:s.name,longitude:s.longitude,latitude:s.latitude,
    minutes:s.minutes,bins:clone(bins),rules:s.rules||rulesFrom(),positionSettings:{}})
   for(const id of item.eventIds){
    if(ids.has(id))throw Error('同一停车记录重复分配')
    ids.set(id,key)
   }
  }
  if(records.some(r=>!ids.has(r.eventId)))throw Error('预览缺少原始停车记录')
  for(const r of records)r.parent=ids.get(r.eventId)
  work.points=[...work.points.filter(p=>!originals.has(p.key)),...split,...unlinked.filter(p=>!points.includes(p))]
 }
 markShared(work.points)
 return work
}

const describe={
 name:['名称',x=>x],type:['用途',x=>types[x]||x],
 bins:['桶配置',xs=>xs.map(b=>b.liter+'L × '+b.count).join('、')||'无'],
 rules:['作业约束',r=>[ruleText(r)||'不限',r.note].filter(Boolean).join(' · ')],
 schedule:['规划频次',s=>s?scheduleLabel(s):'自动建议'],
 repeatVisits:['重复计量',v=>v?'计入':'不计入'],
 estimation:['估量频次',v=>v.useConfig?'公司登记':v.manual?v.manual.period+'天'+v.manual.count+'次':'自动']
}
export function differences(work){
 const rows=[]
 for(const p of work.points){
  if(!p.libraryPointId||!p.savedFields)continue
  const now=settingsOf(p)
  for(const [k,[label,format]] of Object.entries(describe)){
   if(JSON.stringify(now[k])===JSON.stringify(p.savedFields[k]))continue
   rows.push({key:p.key,id:p.libraryPointId,name:p.name,field:k,label,before:format(p.savedFields[k]),after:format(now[k]),value:now[k]})
  }
 }
 return rows
}
export function reviewRows(work,library,candidates){
 if(library.id!==work.libraryId)throw Error('目标库不一致')
 const local=new Map(work.points.map(p=>[p.key,p]))
 const remote=new Map(library.points.map(p=>[p.id,p]))
 const rows=differences(work).map(r=>({...r,blocked:remote.get(r.id)?.revision!==local.get(r.key).libraryRevision}))
 const additions=newPositions(candidates,library.points).filter(c=>!local.get(c.analysisKey||c.parent)?.libraryPointId)
 for(const c of additions)rows.push({index:c.i,key:c.analysisKey||c.parent,field:'add',label:'新增',name:c.settings.name,before:'—',
  after:(types[c.settings.type]||c.settings.type)+' · '+c.eventIds.length+' 次停车'})
 return rows
}
export function reviewBody(work,library,rows){
 const updates=new Map(),indices=[]
 for(const row of rows){
  if(row.blocked)throw Error('库中数据已有更新，请重新匹配后再试')
  if(row.field==='add'){indices.push(row.index);continue}
  if(!updates.has(row.id)){
   const {id,revision,settings}=library.points.find(p=>p.id===row.id)
   updates.set(id,{id,revision,settings:clone(settings)})
  }
  const s=updates.get(row.id).settings
  s[row.field]=row.value
  if(row.field==='bins'){
   s.capacity=row.value.reduce((n,b)=>n+b.liter*b.count,0)
   s.capacitySource='作业分析手动设置'
  }
 }
 return {work,updates:[...updates.values()],indices,last:library.points.at(-1)?.seq||0}
}
export function acceptReview(work,data,rows,last=0){
 const local=new Map(work.points.map(p=>[p.key,p]))
 for(const r of rows){
  const p=local.get(r.key)
  if(!p||r.field==='add')continue
  p.savedFields[r.field]=clone(r.value)
  p.libraryRevision=data.points.find(x=>x.id===r.id).revision
  if(r.field==='schedule')p.savedSchedule=clone(r.value)
 }
 for(const remote of data.points){
  if(remote.seq<=last)continue
  const p=local.get(remote.analysisKey)
  if(!p||p.libraryPointId||!rows.some(r=>r.field==='add'&&r.key===p.key))continue
  p.libraryPointId=remote.id;p.libraryRevision=remote.revision;p.savedFields=settingsOf(p)
 }
 work.libraryId=data.id
}
