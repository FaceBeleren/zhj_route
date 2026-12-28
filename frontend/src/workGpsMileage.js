import {meters} from './parkingOwnership.js'
import {samplesOf} from './workGpsPlayback.js'
import {edgeCosts} from './workRoadCosts.js'

const minute=60000
const jump=(a,b)=>meters(a,b)*3600>150*(b.time-a.time)
const fail=note=>({gps:null,note})
export const gpsRule='仅累计有效定位区间。过滤孤立跳点，超过 5 分钟的内部断档按百度道路补算。首尾缺失超过 5 分钟、单段超过 30 分钟、断档合计超过时段的 20%、仍有异常跳点或补算失败时，不计当天 GPS 里程。'

function inspect(points,start,end){
 const samples=samplesOf(points).filter(p=>p.time>=start&&p.time<=end)
 if(samples.length<2)return fail('GPS 样本不足')
 if(samples[0].time-start>5*minute||end-samples.at(-1).time>5*minute)return fail('GPS 首尾缺失超过 5 分钟')
 let prev=samples[0],measured=0,missing=0,filtered=0
 const gaps=[]
 for(let i=1;i<samples.length;i++){
  const p=samples[i],next=samples[i+1]
  // 只有进出两段都异常且跨过该点后速度合理，才判为孤立漂移。
  if(jump(prev,p)){
   if(next&&jump(p,next)&&!jump(prev,next)){filtered++;continue}
   return fail('GPS 存在无法可靠剔除的跳点')
  }
  const dt=p.time-prev.time
  if(dt>5*minute){
   missing+=dt
   if(dt>30*minute||missing>(end-start)*.2)return fail('GPS 断档过长，无法可靠补算')
   gaps.push([prev,p])
  }else measured+=meters(prev,p)
  prev=p
 }
 return {measured,gaps,filtered}
}

function complete(data,added=0){
 const {measured,gaps,filtered}=data
 const note=[gaps.length?'断档 '+gaps.length+' 处，百度补算 '+(added/1000).toFixed(3)+' km':'',
  filtered?'过滤跳点 '+filtered+' 个':''].filter(Boolean).join(' · ')
 return {gps:measured+added,gpsMeasured:measured,gpsAdded:added,gpsGaps:gaps.length,gpsFiltered:filtered,...(note?{note}:{})}
}

// 纯轨迹计算不使用直线替代缺失道路。
export function trackLength(points,start,end){
 const data=inspect(points,start,end)
 if(data.note)return data
 return data.gaps.length?fail('GPS 断档待补算'):complete(data)
}

export async function gpsMileage(points,start,end,api,signal,openCache){
 const data=inspect(points,start,end)
 if(data.note)return data
 if(!data.gaps.length)return complete(data)
 const edges=data.gaps.map(pair=>pair.map(p=>({...p,key:'tmp:gps:'+p.time})))
 try{
  const matrix=await edgeCosts(edges,true,1,api,signal,()=>{},openCache)
  signal.throwIfAborted()
  let added=0
  for(const [a,b] of edges){
   const m=matrix[a.key][b.key].meters
   if(!Number.isFinite(m)||m*3600>150*(b.time-a.time))return fail('GPS 断档补算道路异常')
   added+=m
  }
  return complete(data,added)
 }catch(e){
  signal.throwIfAborted()
  return fail('GPS 断档 '+edges.length+' 处，百度道路补算失败')
 }
}

export function gpsSummary(rows){
 const sum=k=>rows.reduce((s,r)=>s+(r[k]||0),0)
 if(!rows.length)return {}
 return {gpsAdded:sum('gpsAdded'),gpsGaps:sum('gpsGaps'),gpsFiltered:sum('gpsFiltered')}
}

export function gpsCaption(summary){
 return [summary.gpsGaps?'含 '+summary.gpsGaps+' 处道路补算 '+(summary.gpsAdded/1000).toFixed(3)+' km':'',
  summary.gpsFiltered?'过滤跳点 '+summary.gpsFiltered+' 个':''].filter(Boolean).join(' · ')
}

// 两组对标共用相同的作业日。未执行的日期保留在操作区，断档补算成功仍然可比。
export function comparable(r){
 return Number.isFinite(r?.before??r?.actual)&&Number.isFinite(r?.after??r?.optimized)&&Number.isFinite(r?.gps)
}

export function excludedMileage(rows){
 const excluded=new Map()
 for(const row of rows){
  const r='result' in row?row.result:row
  if(!r||comparable(r)||!('result' in row||'actual' in r||'gps' in r||r.note||r.roadNote||r.error))continue
  excluded.set(row.day,r.error||r.roadNote||r.note||'缺少有效的全程 GPS 或道路里程')
 }
 return excluded
}

export function mileageChange(base,after){
 if(!Number.isFinite(base)||!Number.isFinite(after))return '—'
 const diff=Math.round(base-after)
 return diff===0?'持平':(diff>0?'少走 ':'多走 ')+(Math.abs(diff)/1000).toFixed(3)+' km'
}
