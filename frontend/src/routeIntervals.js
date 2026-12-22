import {inferCalendar} from './routePatterns.js'

// 视图只组合原树的连续列，不改动访问记录和主干判定。
function groupDays(days,sequence){
  const groups=new Map()
  for(const day of days){
    const ids=sequence(day),key=JSON.stringify(ids)
    if(!groups.has(key))groups.set(key,{ids,days:[]})
    groups.get(key).days.push(day)
  }
  return [...groups.values()].sort((a,b)=>b.days.length-a.days.length)
}

export function routeIntervals(tree,minimum=0){
  const {segments,days,nodes}=tree
  const threshold=minimum || Math.max(2,Math.floor(days.length*.1)+1)
  const occasional=dates=>dates.length>0 && dates.length<threshold &&
    !inferCalendar(days,Object.fromEntries(dates.map(d=>[d,1])))
  const columns=segments.map(s=>{
    if(s.anchor)return new Map(days.map(d=>[d,[s.anchor]]))
    const col=new Map()
    for(const v of s.variants)for(const d of v.days)col.set(d,v.ids)
    return col
  })
  // 找出同一次访问在不同日期对应的列，包括被挪到主干另一侧的高频收运点。
  const places=new Map(),changes=[]
  columns.forEach((col,i)=>{
    for(const [day,ids] of col)for(const id of ids){
      if(nodes.get(id).type!=='collect')continue
      if(!places.has(id))places.set(id,new Map())
      const positions=places.get(id)
      if(!positions.has(i))positions.set(i,[])
      positions.get(i).push(day)
    }
    if(segments[i].slot){
      const skipped=days.filter(d=>!col.get(d).length)
      if(occasional(skipped))changes.push({start:i,end:i,dates:skipped})
    }
  })
  for(const [id,positions] of places){
    if(positions.size<2)continue
    const [[home,homeDays],...others]=[...positions].sort((a,b)=>b[1].length-a[1].length)
    if(homeDays.length<Math.max(3,nodes.get(id).days.length*.7))continue
    for(const [i,dates] of others)if(occasional(dates)){
      changes.push({start:Math.min(home,i),end:Math.max(home,i),dates})
    }
  }
  // 同一调整日紧邻的插入列也归入区间，避免在区间边缘再显示一次提示。
  for(const c of changes){
    for(const i of [c.start-1,c.end+1]){
      if(segments[i]?.variants?.some(v=>v.ids.length && occasional(v.days) && v.days.every(d=>c.dates.includes(d)))){
        c.start=Math.min(i,c.start)
        c.end=Math.max(i,c.end)
      }
    }
  }
  // 重叠的移动以及同日连续跳过的主干点共用一次分叉与汇合。
  const ranges=[]
  for(const c of changes.sort((a,b)=>a.start-b.start)){
    const last=ranges.at(-1)
    if(last && (c.start<=last.end || (c.start===last.end+1 && c.dates.some(d=>last.dates.has(d))))){
      last.end=Math.max(last.end,c.end)
      for(const d of c.dates)last.dates.add(d)
    }else ranges.push({...c,dates:new Set(c.dates)})
  }
  function column(i,dates){
    const variants=groupDays(dates,d=>columns[i].get(d))
    if(!variants.some(v=>v.ids.length))return []
    const common=variants.filter((v,j)=>!j || !occasional(v.days))
    return [{key:'c'+i,variants,common,slot:segments[i].slot}]
  }
  const result=[]
  for(let i=0;i<columns.length;i++){
    const range=ranges[0]
    if(range?.start!==i){
      result.push(...column(i,days))
      continue
    }
    ranges.shift()
    const {end,dates}=range
    const usual=days.filter(d=>!dates.has(d))
    const variants=groupDays(days,d=>columns.slice(i,end+1).flatMap(col=>col.get(d)))
    const normal=[]
    for(let j=i;j<=end;j++)normal.push(...column(j,usual))
    result.push({key:'r'+i,variants,normal,dates:[...dates].sort(),
      count:variants.filter(v=>v.days.some(d=>dates.has(d))).length})
    i=end
  }
  return result
}

// 自动展开只依赖当前日期，不能把两个日期的局部走法拼在一起。
export function visibleIntervals(intervals,day,expanded){
  const result=[]
  for(const s of intervals){
    const manual=expanded.includes(s.key)
    const auto=s.dates?s.dates.includes(day):!!day && !s.common.some(v=>v.days.includes(day))
    const open=manual || auto
    const hidden=s.dates?s.count:s.variants.length-s.common.length
    if(hidden){
      const dates=s.dates || s.variants.filter(v=>!s.common.includes(v)).flatMap(v=>v.days).sort()
      result.push({key:s.key,control:true,open,auto,dates,hidden})
    }
    if(s.normal && !open){
      result.push(...visibleIntervals(s.normal,day,expanded))
      continue
    }
    let visible=open?s.variants:s.common
    if(s.dates){
      // 对照当天或最常见的完整常规记录，避免把常规分支相乘后铺成十几列。
      const adjusted=s.variants.filter(v=>v.days.some(d=>s.dates.includes(d)))
      const regular=s.variants.filter(v=>!adjusted.includes(v))
      const reference=regular.find(v=>v.days.includes(day)) || regular[0]
      visible=reference?[reference,...adjusted]:adjusted
    }else if(auto && !manual){
      visible=[...s.common,s.variants.find(v=>v.days.includes(day))]
    }
    if(visible.length===1 && !visible[0].ids.length)continue
    result.push({key:'v'+s.key,visible,slot:s.slot,adjusted:s.dates})
  }
  return result
}
