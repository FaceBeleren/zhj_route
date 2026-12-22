const dateNumber=day=>Date.parse(day)/86400000
const weekday=day=>new Date(day).getUTCDay()
const weekNames='日一二三四五六'

// 只提取常见到访日历。漏访、额外到访和同日次数偏差留作证据，不修改计量。
export function inferCalendar(days,counts){
  const active=days.filter(d=>counts[d]>0)
  if(active.length<3)return null
  const candidates=[]
  function consider(period,match,label,weekdays){
    const expected=days.filter(match)
    const hits=expected.filter(d=>counts[d]>0)
    if(hits.length<3 || hits.length/expected.length<.75 || hits.length/active.length<.75)return
    const extra=active.filter(d=>!match(d)), missing=expected.filter(d=>!counts[d])
    const errors=extra.length+missing.length
    if(errors>Math.max(1,Math.floor(days.length*.15)))return
    const repeats=hits.map(d=>counts[d]).sort((a,b)=>a-b)
    const n=repeats[Math.floor((repeats.length-1)/2)]
    const changed=hits.filter(d=>counts[d]!==n)
    const stable=changed.length<=hits.length*.25
    candidates.push({label:label+(stable?n+'次':'到访'),period,weekdays,extra,missing,changed,
      errors,expected,phase:expected[0],count:stable?n:null})
  }
  const start=dateNumber(days[0])
  for(const period of [1,2,3,4,5,6]){
    for(let phase=0;phase<period;phase++){
      consider(period,d=>(dateNumber(d)-start)%period===phase,period===1?'每天':'每'+period+'天')
    }
  }
  if(days.length>=14){
    const observed=[1,2,3,4,5,6,0].filter(w=>{
      const ds=days.filter(d=>weekday(d)===w)
      return ds.length>=2 && ds.filter(d=>counts[d]).length>ds.length/2
    })
    if(observed.length && observed.length<7){
      const title=observed.join()==='1,2,3,4,5'?'工作日':'每周'+observed.map(w=>weekNames[w]).join('、')
      consider(7,d=>observed.includes(weekday(d)),title+(observed.length>1?'各':''),observed)
    }
  }
  return candidates.sort((a,b)=>a.errors-b.errors || a.period-b.period)[0] || null
}

export function calendarNote(c){
  if(!c)return '当前日期分布没有稳定周期'
  return [c.label,'参考起日 '+c.phase,c.extra.length?'额外到访 '+c.extra.join('、'):'',
    c.missing.length?'未到访 '+c.missing.join('、'):'',c.changed.length?'次数不同 '+c.changed.join('、'):''].filter(Boolean).join(' · ')
}

function encode(rows,detail,nodes){
  const seen=new Map()
  return rows.map(v=>{
    const key=JSON.stringify([v.key,detail?v.location:null])
    const nth=(seen.get(key)||0)+1
    seen.set(key,nth)
    const id=JSON.stringify([key,nth])
    if(!nodes.has(id))nodes.set(id,{id,key:v.key,location:v.location,type:v.type,name:v.name,nth,days:[],counts:{},ranks:[]})
    const node=nodes.get(id)
    node.days.push(v.day)
    node.counts[v.day]=1
    node.ranks.push(v.order)
    return id
  })
}

export const facilityLabels={disposal:'处理厂',station:'中转站',fuel:'加油站',wash:'清洗点',base:'车队 / 停车场'}

// 编码带当天的访问序号，故每个 id 在一条路线中唯一。
// 取主干节点在当天序列中的最长递增子序列，等长时优先较早到访的位置。
function alignedSlots(trunk,indices){
  const tails=[],prev=[]
  for(let i=0;i<trunk.length;i++){
    const at=indices.get(trunk[i])
    if(at===undefined)continue
    let lo=0,hi=tails.length
    while(lo<hi){
      const mid=(lo+hi)>>1
      if(indices.get(trunk[tails[mid]])<at)lo=mid+1
      else hi=mid
    }
    prev[i]=tails[lo-1]
    tails[lo]=i
  }
  const slots=new Set()
  for(let i=tails.at(-1);i!==undefined;i=prev[i])slots.add(i)
  return slots
}

// 偶数列存放主干之间的实际访问，奇数列存放主干或跳过。
// 每个日期在每列只能走一条分支，前移和后移都保留原访问 id。
function alignRoutes(trunk,paths,nodes){
  const columns=Array.from({length:2*trunk.length+1},()=>new Map())
  function append(column,day,ids){
    const key=JSON.stringify(ids)
    if(!column.has(key))column.set(key,{ids,days:[]})
    column.get(key).days.push(day)
  }
  for(const {ids,indices,day} of paths){
    const slots=alignedSlots(trunk,indices)
    // 未对齐的访问紧跟上一站，首站前移时放在树顶。
    let from=0,gap=0
    trunk.forEach((id,i)=>{
      const hit=slots.has(i)
      if(hit){
        const to=indices.get(id)
        append(columns[2*gap],day,ids.slice(from,to))
        from=to+1
        gap=i+1
      }else append(columns[2*i+2],day,[])
      append(columns[2*i+1],day,hit?[id]:[])
    })
    append(columns[2*gap],day,ids.slice(from))
  }
  const segments=[]
  columns.forEach((column,i)=>{
    const variants=[...column.values()].sort((a,b)=>b.days.length-a.days.length)
    if(!variants.some(v=>v.ids.length))return
    const slot=i%2?trunk[(i-1)/2]:null
    if(slot && variants.length===1)segments.push({anchor:slot})
    else segments.push({variants,slot})
    for(const id of new Set(variants.flatMap(v=>v.ids))){
      const node=nodes.get(id)
      node.positions=(node.positions||0)+1
    }
  })
  return segments
}

export function routePattern(visits,validDays,{car,trip=0,detail=false,minSupport=.8,showFacilities=false}){
  const streams=new Map(validDays.map(d=>[d,[]]))
  for(const v of visits){
    if(v.car!==car || !streams.has(v.day))continue
    if(v.type!=='collect' && !(showFacilities && facilityLabels[v.type]))continue
    // tripKnown 只标在收运访问上，辅助点沿用所属趟次。
    if(trip && (v.trip!==trip || (v.type==='collect' && !v.tripKnown)))continue
    streams.get(v.day).push(v)
  }
  const nodes=new Map(),paths=[]
  for(const [day,rows] of streams){
    if(!rows.some(v=>v.type==='collect'))continue
    rows.sort((a,b)=>a.order-b.order)
    const ids=encode(rows,detail,nodes)
    // 主干和路线种数只比较收运点，展示分支保留中途停靠。
    const collection=ids.filter(id=>nodes.get(id).type==='collect')
    paths.push({day,ids,collection,indices:new Map(ids.map((id,i)=>[id,i]))})
  }
  const days=paths.map(p=>p.day)
  for(const node of nodes.values()){
    node.calendar=inferCalendar(days,node.counts)
    node.rank=node.ranks.reduce((a,b)=>a+b,0)/node.ranks.length
  }
  const candidates=[...nodes.values()].filter(n=>n.type==='collect' && n.days.length>=Math.max(2,days.length*minSupport))
    .sort((a,b)=>b.days.length-a.days.length || a.rank-b.rank)
  const trunk=[]
  let matching=paths
  for(const node of candidates){
    const present=matching.filter(p=>p.indices.has(node.id))
    const slots=Array.from({length:trunk.length+1},()=>[])
    for(const path of present){
      const i=trunk.findIndex(id=>path.indices.get(id)>path.indices.get(node.id))
      slots[i<0?trunk.length:i].push(path)
    }
    const best=slots.reduce((a,b)=>a.length>=b.length?a:b)
    if(best.length<days.length*minSupport)continue
    trunk.splice(slots.indexOf(best),0,node.id)
    matching=best
  }
  const segments=alignRoutes(trunk,paths,nodes)
  const matched=new Set(matching.map(p=>p.day))
  return {nodes,days,trunk,segments,matched,exceptions:days.filter(d=>!matched.has(d)),
    routes:new Map(paths.map(p=>[p.day,p.ids])),variantCount:new Set(paths.map(p=>JSON.stringify(p.collection))).size}
}
