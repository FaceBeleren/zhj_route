const ms=86400000
export const shiftDate=(d,i)=>new Date(Date.parse(d)+i*ms).toISOString().slice(0,10)
export const weekNames='日一二三四五六'
export function validSchedule(s){
 if(!s||!Number.isSafeInteger(s.count)||s.count<1)return false
 if(s.mode==='weekly')return Array.isArray(s.weekdays)&&s.weekdays.length>0&&
   s.weekdays.every(d=>Number.isInteger(d)&&d>=0&&d<=6)
 return s.mode==='interval'&&Number.isSafeInteger(s.period)&&s.period>0&&
   /^\d{4}-\d{2}-\d{2}$/.test(s.anchor)&&Number.isFinite(Date.parse(s.anchor))&&shiftDate(s.anchor,0)===s.anchor
}
export function historical(row){
 const c=row.calendar
 if(!c?.count)return null
 return {mode:c.weekdays?'weekly':'interval',weekdays:c.weekdays?.slice()||[],period:c.period,anchor:c.phase,count:c.count}
}
export function registered(row,f){
 if(!f?.count||!(f.period===1||f.count===1))return null
 const h=historical(row)
 const anchor=h?.period===f.period?h.anchor:Object.keys(row.counts||{}).filter(d=>row.counts[d]).sort().at(-1)
 return {mode:'interval',period:f.period,count:f.count,anchor:anchor||'',weekdays:[]}
}
// 配置给出周期内的总次数，不能据此猜出具体星期。
export function comparison(row){
 const h=historical(row),f=row.configured
 if(!f)return h?'历史推断':'待设置'
 if(f.changed)return '登记有变化'
 if(!h)return f.count===0?'登记停收':validSchedule(registered(row,f))?'登记参考':'待定日期'
 const total=h.count*(h.weekdays?.length||1)
 if(total*f.period!==h.period*f.count)return '频次冲突'
 if(!h.weekdays?.length&&h.period!==f.period)return '节奏待核'
 return '一致'
}
export function canConfirm(row){
 return !row.schedule&&!row.useConfig&&!row.manual&&validSchedule(historical(row))&&['一致','历史推断'].includes(comparison(row))
}
export function suggestion(row){
 if(row.schedule)return row.schedule
 if(row.useConfig||row.manual)return registered(row,row.useConfig?row.configured:row.manual)
 const h=historical(row)
 if(h)return h
 // 多个子位置不能仅凭父级登记自动复制相同任务。
 if(row.sharedConfig)return null
 return registered(row,row.configured)
}
export function scheduleLabel(s){
 if(!validSchedule(s))return '待确认'
 const when=s.mode==='weekly'?'周'+[...s.weekdays].sort((a,b)=>(a||7)-(b||7)).map(d=>weekNames[d]).join('、'):
 s.period===1?'每天':'每'+s.period+'天（基准 '+s.anchor+'）'
 return when+' × '+s.count
}
export function makeCalendar(rows,start,length=30){
 if(!start||!Number.isFinite(Date.parse(start)))return []
 const rules=rows.filter(r=>r.type==='collect').map(row=>({row,s:suggestion(row)})).filter(x=>validSchedule(x.s))
 return Array.from({length},(_,i)=>{
  const day=shiftDate(start,i),week=new Date(day).getUTCDay()
  const tasks=[]
  let volume=0,minutes=0,count=0,missing=0
  for(const {row,s} of rules){
   if(s.mode==='weekly'?!s.weekdays.includes(week):(Date.parse(day)-Date.parse(s.anchor))/ms%s.period!==0)continue
   tasks.push({key:row.key,name:row.name,count:s.count,confirmed:!!row.schedule})
   count+=s.count
   const duration=row.minutes??row.avgStop
   if(!row.volume||duration==null)missing++
   volume+=(row.volume||0)*s.count
   minutes+=(duration||0)*s.count
  }
  return {day,week,count,tasks,volume,minutes,missing}
 })
}

// 批量采用登记值仍按各位置自己的历史基准日排班，只有手填才统一日期。
export function batchSchedules(rows,source,target){
 return rows.map(r=>{
  let schedule,reason=''
  if(source==='registered'){
   schedule=registered(r,r.configured)
   if(!r.configured)reason='无登记频次'
   else if(!schedule)reason='登记未明确执行日期'
   else if(!schedule.anchor){
    if(schedule.period===1)schedule.anchor=target.anchor
    else reason='缺少基准日'
   }
  }else if(source==='history'){
   schedule=historical(r)
   if(!schedule)reason='无明确历史规律'
  }else if(source==='target')schedule=target
  else if(source==='reset'){
   schedule=null
   if(!r.schedule)reason='已是建议状态'
  }else throw Error('未知频次来源')
  if(source!=='reset'&&!reason&&!validSchedule(schedule))reason='频次或日期不完整'
  return {key:r.key,name:r.name,parent:source==='registered'&&r.sharedConfig,reason,
   schedule:schedule?{...schedule,weekdays:[...(schedule.weekdays||[])]}:null}
 })
}

// 和频次表共用有效日口径。只折算未确认的收运点，按末次有效到访延续间隔。
export function ratioSchedules(rows,days,minimum){
 if(!Number.isSafeInteger(minimum)||minimum<1)return []
 const valid=days.filter(d=>!d.status).map(d=>d.day).sort()
 if(!valid.length)return []
 const changes=[]
 for(const row of rows){
  if(row.type!=='collect'||row.schedule)continue
  let total=0,anchor
  for(const day of valid){
   const n=row.counts[day]
   if(n>0){total+=n;anchor=day}
  }
  if(total<minimum)continue
  const period=Math.max(1,Math.round(valid.length/total))
  const count=Math.max(1,Math.round(total/valid.length))
  changes.push({key:row.key,schedule:{mode:'interval',period,count,anchor,weekdays:[]}})
 }
 return changes
}
