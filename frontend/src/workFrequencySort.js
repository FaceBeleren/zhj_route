import {comparison,historical,suggestion,validSchedule} from './workSchedule.js'

const collator=new Intl.Collator('zh-CN',{numeric:true})
// 周排班和隔日排班统一按日均次数比较，不按日期字符串排序。
function rate(s){
 if(!s)return null
 if(s.mode==='weekly')return s.count*s.weekdays.length/7
 return s.period>0?s.count/s.period:null
}
function value(r,key){
 switch(key){
  case 'name':return r.location?[r.parentName,r.location,r.name].join(' '):r.name
  case 'configured':return rate(r.configured)
  case 'history':return rate(historical(r))??r.calendar?.label??r.pattern
  case 'errors':return r.calendar?r.calendar.errors+r.calendar.changed.length:null
  case 'comparison':return comparison(r)
  case 'plan':return validSchedule(suggestion(r))?rate(suggestion(r)):null
  case 'status':return r.schedule?'已确认':validSchedule(suggestion(r))?'建议':'待确认'
  case 'active':case 'count':case 'meanGap':case 'medianGap':case 'longest':return r[key]
  default:return r.counts[key]||0
 }
}
export function sortFrequencyRows(rows,key,direction=1){
 if(!key)return rows
 return rows.map(row=>({row,v:value(row,key)})).sort(({v:a},{v:b})=>{
  if(a==null||b==null)return Number(a==null)-Number(b==null)
  if(typeof a!==typeof b)return typeof a==='number'?-1:1
  return direction*(typeof a==='number'?a-b:collator.compare(a,b))
 }).map(x=>x.row)
}
