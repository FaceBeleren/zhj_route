export const newBin=()=>({liter:660,count:6})
export const orderLabels={any:'不限',first:'必须首个收运',last:'必须最后收运',early:'尽量靠前',late:'尽量靠后'}
export const tripLabels={any:'不限',fixed:'固定',prefer:'优先'}
export function rulesFrom(row={}){
  return {allowTimeBegin:row.allowTimeBegin||'',allowTimeEnd:row.allowTimeEnd||'',
    barredTimeBegin:row.barredTimeBegin||'',barredTimeEnd:row.barredTimeEnd||'',
    finish:'',tripMode:'any',trip:1,order:'any',note:''}
}

export function restoreRules(work,plan){
  const rows=plan?.ownership?.cache?.[work.targetId || plan.summary?.targetId || work.params.routeId]?.rows || []
  const registered=new Map(rows.map(r=>['facility:'+r.facilityId,r]))
  for(const p of work.points){
    p.registeredRules??=rulesFrom(registered.get(p.key))
    p.rules??={...p.registeredRules}
    p.positionSettings??={}
  }
  return work
}

export function ruleText(r){
  if(!r)return ''
  return [
    r.allowTimeBegin||r.allowTimeEnd?'准入 '+(r.allowTimeBegin||'不限')+'–'+(r.allowTimeEnd||'不限'):'',
    r.barredTimeBegin&&r.barredTimeEnd?'禁止 '+r.barredTimeBegin+'–'+r.barredTimeEnd:'',
    r.finish?'完成 ≤ '+r.finish:'',
    r.tripMode!=='any'?tripLabels[r.tripMode]+'第'+r.trip+'趟':'',
    r.order!=='any'?orderLabels[r.order]:''
  ].filter(Boolean).join(' · ')
}

const seconds=t=>{const [h,m,s=0]=t.split(':').map(Number);return h*3600+m*60+s}
const limit=(t,end=false)=>seconds(t)+(end && t.length===5?59:0)
function inside(t,from,to){
  const a=from?seconds(from):0,b=to?limit(to,true):86399
  return a<=b?t>=a && t<=b:t>=a || t<=b
}

// 历史对照只标注差异，不改变司机实际行驶顺序。跨午夜按本次到访所在的准入窗口计算。
export function inspectVisit(v,r){
  const issues=[],notes=[]
  if(!r)return {issues,notes}
  const start=Math.floor(v.start/1000+28800)%86400
  if(!inside(start,r.allowTimeBegin,r.allowTimeEnd))issues.push('不在准入时段')
  if(r.barredTimeBegin && r.barredTimeEnd && inside(start,r.barredTimeBegin,r.barredTimeEnd))issues.push('禁止时段进入')
  if(r.finish){
    let deadline=limit(r.finish,true)
    const anchor=r.allowTimeBegin?seconds(r.allowTimeBegin):v.shiftStart
    if(anchor!=null && deadline<anchor && start>=anchor)deadline+=86400
    if(start+(Math.floor(v.end/1000)-Math.floor(v.start/1000))>deadline)issues.push('超过完成时间')
  }
  if(!v.tripKnown){
    if(r.tripMode!=='any'||r.order!=='any')notes.push('未识别卸料，趟次和顺序待核实')
  }else{
    if(r.tripMode!=='any' && v.trip!==r.trip)(r.tripMode==='fixed'?issues:notes).push('实际第'+v.trip+'趟')
    if(r.order==='first' && v.rank!==1)issues.push('非首个收运')
    if(r.order==='last' && v.rank!==v.size)issues.push('非末个收运')
    if(r.order==='early' && v.rank>(v.size+1)/2)notes.push('未靠前')
    if(r.order==='late' && v.rank<(v.size+1)/2)notes.push('未靠后')
  }
  return {issues,notes}
}

export function rankVisits(visits,points,shiftStart,parentVisits){
  const streams=new Map()
  for(const v of visits){
    const key=JSON.stringify([v.car,v.day])
    if(!streams.has(key))streams.set(key,[])
    streams.get(key).push(v)
  }
  for(const stream of streams.values()){
    const known=stream.some(v=>['station','disposal'].includes(v.type))
    const trips=new Map()
    for(const v of stream.filter(v=>v.type==='collect')){
      if(!trips.has(v.trip))trips.set(v.trip,[])
      trips.get(v.trip).push(v)
    }
    for(const group of trips.values())group.forEach((v,i)=>{
      Object.assign(v,{tripKnown:known,rank:i+1,size:group.length,shiftStart})
      const p=points.get(v.key)
      // 继承的首末要求针对整站，避免一次访问含多个位置时误报。
      const parent=parentVisits?.get(v.parentVisitId)
      const override=p.positionSettings?.[v.location]?.rules
      const check=parent && !override?{...v,rank:parent.rank,size:parent.size}:v
      Object.assign(v,inspectVisit(check,override || p.rules))
    })
  }
}

export function tripStats(items){
  const trips=new Map()
  for(const v of items.filter(v=>v.tripKnown)){
    if(!trips.has(v.trip))trips.set(v.trip,{trip:v.trip,count:0,first:0,last:0,ranks:[]})
    const t=trips.get(v.trip)
    t.count++
    if(v.rank===1)t.first++
    if(v.rank===v.size)t.last++
    t.ranks.push(v.rank)
  }
  return [...trips.values()].sort((a,b)=>b.count-a.count || a.trip-b.trip)
}
