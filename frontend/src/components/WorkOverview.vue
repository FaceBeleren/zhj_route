<template>
 <section class="overview">
  <div class="cards">
   <button v-for="v in data.variants" :key="v.key" :class="{active:view===v.key}" :aria-pressed="view===v.key" @click="show(v.key)">
    <strong>{{v.key}} 走法</strong>
    <span>{{condition(v.key)}}</span>
    <span v-if="v.days">{{v.days}} 天 · {{span(v.minTrips,v.maxTrips)}} 趟 · 日均 {{km(v.mean)}} km（{{km(v.min)}}–{{km(v.max)}}）</span>
    <span v-else>30 天内没有使用</span>
    <span v-if="v.conflicts" class="warn">{{v.conflicts}} 天有约束冲突</span>
   </button>
   <button v-if="data.variants.length>1" :class="{active:view==='AB'}" :aria-pressed="view==='AB'" @click="show('AB')">
    <strong>A / B 对比</strong>
    <span>第 {{plan.branch.trip}} 趟主线调序</span>
    <span>{{data.moved.length}} 个位置调序</span>
   </button>
  </div>
  <p>里程取 30 天实际排程，含当天插入的点{{data.idle?'，不含 '+data.idle+' 个无任务日':''}}。只连接计划中实际相邻的两站。分支天数仅适用于当前走法，选日期可看完整路线。</p>
  <div class="switches">
   <label><input type="checkbox" v-model="layersOn.inserted"> 周期与按需（{{data.inserted.length}}）</label>
   <label><input type="checkbox" v-model="layersOn.missing"> 未纳入位置（{{data.missing.length}}）</label>
   <label><input type="checkbox" v-model="layersOn.loose"> 未归属停车（{{data.loose.length}}）</label>
   <label><input type="checkbox" v-model="tags"> 显示频次标签</label>
   <button @click="focus=area()">看收运区</button>
   <button @click="focus=[...area(),draft.base,draft.dump]">看全程</button>
   <span v-if="loading" role="status">正在读取道路 {{progress}}</span>
   <button v-if="loading" @click="stop">停止</button>
   <button v-else-if="road&&straight" @click="load">重试缺少的道路</button>
  </div>
  <p v-if="straight&&!loading" class="warn">{{road?straight+' 段缺少百度道路，':'当前为直线试排，'}}未获取道路的段用直线虚线示意。</p>
  <RouteMapPanel :original-points="[]" :show-original="false" :show-playback="false" :show-optimized-toggle="false"
   :optimized-points="markers" :route-layers="layers" :focus-legend-on-click="true" selectable-markers
   :focus-points="focus" changed-point-color="#e11d48" @select-point="p=>selected=String(p.facilityId)"/>
  <p class="legend">
   <span>实心为主线，编号为趟次和主线序号</span><template v-if="view!=='AB'"><span class="green">绿色为周期支线</span><span class="orange">橙色为按需支线</span><span>灰色虚线为跳过支线</span></template>
   <span v-if="view==='AB'"><i class="purple"></i>紫色点为调序，蓝线 A / 橙线 B / 灰线共用</span><span>红色空心：未纳入</span><span>灰色实心：未归属停车</span><span>红色实心：当前选中</span>
  </p>
  <p v-if="current" role="status"><strong>{{current.facilityName}}</strong>　{{current.note}}</p>

  <details v-if="branches.length" open class="branch-list">
   <summary>分支与跳过 · {{branches.length}} 个区间</summary>
   <div class="fork" v-for="g in branches" :key="g.key">
    <strong>{{g.variant}} · 第 {{g.trip}} 趟　{{g.from.name}} → {{g.to.name}}</strong>
    <div class="paths">
     <div v-for="path in g.paths" :key="path.dates[0]" class="path" :class="{skip:!path.points.length}">
      <div class="steps">
       <span v-if="!path.points.length">直接到下一站</span>
       <button v-for="p in path.points" :key="p.id" :class="{extra:p.kind==='按需'}" @click="pick(p.id,g.variant)">
        {{p.name}}<small>{{p.frequency}}</small>
       </button>
      </div>
      <details><summary>{{path.dates.length}} 天 · 查看日期</summary>
       <button v-for="d in path.dates" :key="d" @click="emit('date',d)">{{d.slice(5)}}</button>
      </details>
     </div>
    </div>
   </div>
   <small>同一区间每个框代表一种实际排法。日期关联其他区间，不能任意拼接。</small>
  </details>
  <details v-if="data.moved.length" open>
   <summary>A / B 调序位置 · 第 {{plan.branch.trip}} 趟 · {{data.moved.length}} 个</summary>
   <div class="list"><button v-for="m in data.moved" :key="m.id" :class="{active:selected===m.id}" @click="pick(m.id,'AB')">{{m.name}}<small>A 第 {{m.a}} → B 第 {{m.b}}</small></button></div>
  </details>
  <details v-if="data.crossing.length">
   <summary>按日期换趟的位置 · {{data.crossing.length}} 个</summary>
   <div class="list"><button v-for="c in data.crossing" :key="c.id" :class="{active:selected===c.id}" @click="pick(c.id)">{{c.name}}<small>{{crossingText(c)}}</small></button></div>
  </details>
  <details v-if="data.missing.length" open>
   <summary>未纳入位置 · {{data.missing.length}} 个</summary>
   <div v-for="g in reasons" :key="g.name">
    <h4>{{g.name}} · {{g.items.length}} 个</h4>
    <div class="list"><button v-for="m in g.items" :key="m.id" :disabled="!m.located" :class="{active:selected===m.id}" @click="pick(m.id)">{{m.name}}<small>到访 {{m.active}} 天{{m.located?'':' · 无坐标，无法上图'}}</small></button></div>
   </div>
  </details>
  <details v-if="data.loose.length">
   <summary>未归属停车 · {{data.loose.length}} 处</summary>
   <p>可能是漏掉的收运点，也可能是等灯或休息，请回停车归属中核实。</p>
   <div class="list"><button v-for="m in data.loose" :key="m.id" :disabled="!m.located" :class="{active:selected===m.id}" @click="pick(m.id)">{{m.name}}<small>{{m.reason}} · {{m.active}} 天 {{m.count}} 次</small></button></div>
  </details>
 </section>
</template>
<script setup>
import {computed,onBeforeUnmount,onMounted,reactive,ref,shallowRef,watch} from 'vue'
import RouteMapPanel from './RouteMapPanel.vue'
import {overview,routeGraph,legKey} from '../workOverview.js'
import {overviewRoads} from '../workRoadCosts.js'
const emit=defineEmits(['date'])
const props=defineProps({work:Object,stats:Object,draft:Object,plan:Object,api:Function})
const data=computed(()=>overview(props.work,props.stats,props.draft,props.plan))
const road=computed(()=>props.draft.options.road)
const mode=ref('A'),selected=ref('')
const view=computed(()=>data.value.variants.length>1?mode.value:'A')
const tags=ref(false)
const layersOn=reactive({inserted:true,missing:true,loose:false})
const colors=['#1976d2','#f97316','#109b62','#a26908','#0891b2']
const grey='#64748b',faded='#b6c2d0',purple='#8b5cf6',site='#c65b06'

const km=m=>(m/1000).toFixed(1)
const span=(a,b)=>a===b?a:a+'–'+b
const crossingText=c=>c.trips.map(t=>'第 '+t.trip+' 趟 '+t.count+' 天').join(' · ')
function condition(key){
 const b=props.plan.branch
 return b?((key==='B')!==b.inverted?'收':'不收')+'「'+b.name+'」的日期':'所有作业日'
}
function show(key){mode.value=key;selected.value=''}
function pick(id,key){
 if(key)mode.value=key
 if(id.startsWith('missing:'))layersOn.missing=true
 else if(id.startsWith('stop:'))layersOn.loose=true
 else if(data.value.inserted.some(s=>s.id===id))layersOn.inserted=true
 selected.value=id
 const target=markers.value.find(m=>m.facilityId===id)
 if(target)focus.value=[target]
}
// 卸料点常在几十公里外，默认只看收运区，否则收运点会挤在一起。
const area=()=>props.draft.slots.map(({longitude,latitude})=>({longitude,latitude}))
const focus=shallowRef(area())
const reasons=computed(()=>{
 const groups=new Map()
 for(const m of data.value.missing){
  if(!groups.has(m.reason))groups.set(m.reason,[])
  groups.get(m.reason).push(m)
 }
 return [...groups].map(([name,items])=>({name,items}))
})

const graphs=computed(()=>data.value.variants.map((v,i)=>routeGraph(props.plan,props.draft,i+1)))
const activeGraphs=computed(()=>view.value==='AB'?graphs.value:[graphs.value[view.value==='B'?1:0]])
const branches=computed(()=>graphs.value.flatMap((g,i)=>{
 const variant=i?'B':'A'
 if(view.value!=='AB'&&view.value!==variant)return []
 return g.groups.map((b,j)=>({...b,variant,key:variant+'-'+j}))
}))
const routes=computed(()=>{
 const all=[]
 data.value.variants.forEach((v,i)=>{
  if(view.value!=='AB'&&v.key!==view.value)return
  const graph=graphs.value[i]
  for(const t of v.trips){
   const compare=view.value==='AB'
   let legs=graph.legs.filter(l=>l.trip===t.trip)
   if(compare){
    const other=graphs.value[1-i]
    const keys=new Set(other.legs.filter(l=>l.trip===t.trip).map(l=>legKey(l.from,l.to)))
    legs=legs.map(l=>({...l,common:keys.has(legKey(l.from,l.to))})).filter(l=>!i||!l.common)
   }
   if(!layersOn.inserted)legs=legs.filter(l=>!['extra','periodic'].includes(l.kind))
   const stops=t.stops.filter(s=>graph.visits.has(s.id))
   if(compare&&i&&!legs.length&&t.trip!==props.plan.branch.trip)continue
   all.push({...t,stops,legs,key:v.key+'-'+t.trip,label:(compare?v.key+' · ':'')+'第'+t.trip+'趟',
    color:compare?colors[i]:'#2164bc'})
  }
 })
 return all
})
const lineColor=(r,l)=>view.value==='AB'?(l.common?faded:r.color):
 ({periodic:'#088561',extra:'#e27c14',skip:grey,main:r.color})[l.kind]
const same=(a,b)=>Number(a.longitude)===Number(b.longitude)&&Number(a.latitude)===Number(b.latitude)
const roads=shallowRef(new Map())
const straight=computed(()=>new Set(routes.value.flatMap(r=>r.legs).filter(l=>!same(l.from,l.to)&&!roads.value.has(legKey(l.from,l.to))).map(l=>legKey(l.from,l.to))).size)

const marker=(p,facilityId,label,routeColor,note,extra)=>({facilityId,facilityName:p.name,longitude:p.longitude,latitude:p.latitude,
 overviewOrder:label,routeColor,note,comparisonSelected:selected.value===facilityId,...extra})
const siteMarkers=computed(()=>({
 base:marker(props.draft.base,'site:base','车队',site,'出发与收车'),
 dump:marker(props.draft.dump,'site:dump','卸料',site,'每趟卸料')
}))
const crossing=computed(()=>new Map(data.value.crossing.map(c=>[c.id,'按日期换趟：'+crossingText(c)])))
const mainMarkers=computed(()=>{
 const moved=new Map(data.value.moved.map(m=>[m.id,m])),result=new Map()
 for(const r of routes.value)r.stops.forEach((s,i)=>{
  if(result.has(s.id))return
  const m=view.value==='AB'&&moved.get(s.id)
  const note=['主线第 '+s.trip+' 趟第 '+(i+1)+' 站',m&&'A 第 '+m.a+' → B 第 '+m.b,crossing.value.get(s.id)].filter(Boolean).join('；')
  result.set(s.id,marker(s,s.id,m?'A'+m.a+'→B'+m.b:s.trip+'-'+(i+1),m?purple:r.color,note,{hideLabel:view.value==='AB'&&s.trip!==props.plan.branch.trip}))
 })
 return result
})
const insertedMarkers=computed(()=>!layersOn.inserted?[]:data.value.inserted.filter(s=>activeGraphs.value.some(g=>g.visits.has(s.id))).map(s=>({trip:s.trip,point:marker(s,s.id,s.label,
 s.kind==='按需'?'#e27c14':'#088561',
 [s.kind+' · '+s.label+' · 30 天执行 '+s.executed+' 天 · 第 '+s.trip+' 趟',crossing.value.get(s.id)].filter(Boolean).join('；'),{hollow:true,hideLabel:!tags.value})})))
const markers=computed(()=>[siteMarkers.value.base,siteMarkers.value.dump,...mainMarkers.value.values(),...insertedMarkers.value.map(x=>x.point),
 ...(layersOn.missing?data.value.missing.filter(m=>m.located).map(m=>marker(m,m.id,'未纳入','#be3345','未纳入 · '+m.reason+' · 到访 '+m.active+' 天',{hollow:true,hideLabel:!tags.value})):[]),
 ...(layersOn.loose?data.value.loose.filter(m=>m.located).map(m=>marker(m,m.id,'停车',grey,m.reason+' · '+m.active+' 天 '+m.count+' 次',{hideLabel:!tags.value})):[])])
const current=computed(()=>markers.value.find(m=>m.facilityId===selected.value))
const layers=computed(()=>routes.value.map(r=>{
 const {base,dump}=siteMarkers.value
 const points=[...(r.trip===data.value.variants[0].trips[0].trip?[base]:[]),dump,...r.stops.map(s=>mainMarkers.value.get(s.id)),
  ...insertedMarkers.value.filter(x=>x.trip===r.trip).map(x=>x.point)]

 const segments=r.legs.map(l=>{
  const path=roads.value.get(legKey(l.from,l.to))
  return {path:path||[l.from,l.to],pathSource:path?'OD_CACHE':'DIRECT',color:lineColor(r,l),dashed:!path||l.kind==='skip'}
 })
 return {separate:true,key:r.key,label:r.label+(r.stops.length?' · 主线 '+r.stops.length+' 站':' · 按当天任务安排'),color:r.color,points,segments,
  templateReference:r.legs.some(l=>!same(l.from,l.to)&&!roads.value.has(legKey(l.from,l.to)))}
}))

const loading=ref(false),progress=ref('')
let request
function stop(){request?.abort();loading.value=false}
async function load(){
 stop()
 if(!road.value)return
 const {signal}=request=new AbortController()
 const legs=[...new Map(graphs.value.flatMap(g=>g.legs).map(l=>[legKey(l.from,l.to),l])).values()]
  .filter(l=>!same(l.from,l.to)&&!roads.value.has(legKey(l.from,l.to)))
 loading.value=true;progress.value=''
 try{
  if(!legs.length)return
  const found=await overviewRoads(legs,props.api,signal,(n,total)=>{if(!signal.aborted)progress.value=n+' / '+total})
  if(signal.aborted)return
  const next=new Map(roads.value)
  for(const l of found.lines)next.set(legKey(legs[l.index].from,legs[l.index].to),l.path)
  roads.value=next
 }catch{ /* 缺少的路段保留虚线示意，并提供重试 */ }
 finally{if(!signal.aborted)loading.value=false}
}
onMounted(load)
watch(()=>props.plan,()=>{roads.value=new Map();selected.value='';focus.value=area();load()})
onBeforeUnmount(()=>request?.abort())
</script>
<style scoped>
.green{color:#087553}.orange{color:#ab5308}
.branch-list{max-height:460px;overflow:auto;border:1px solid #dce6f3;border-radius:9px;padding:12px}
.fork{padding:10px 0;border-top:1px solid #e1eaf4}
.paths,.steps{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-top:6px}
.paths{align-items:stretch}
.path{padding:5px 10px;border:1px solid #b4e1d1;background:#f0fbf6;border-radius:8px}
.path.skip{background:#f7f9fc;border:1px dashed #aab9cb}
.path button{background:white;color:#076c55;border:1px solid #bbded1;border-radius:5px;padding:5px;cursor:pointer;text-align:left}
.path button.extra{color:#a85311;border-color:#efbc88}
.path small{display:block;margin-top:3px}
.path summary{font-size:12px;margin:6px 0}
.overview{display:grid;gap:10px;min-width:0;grid-template-columns:minmax(0,1fr)}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:10px}
.cards button{display:grid;gap:5px;text-align:left;max-width:none;padding:12px 14px;border:1px solid #cedbee;border-radius:9px;background:white;color:#244466;font:inherit;cursor:pointer}
.cards button.active{border-color:#185ebc;background:#edf4fc;color:#144b91;box-shadow:inset 0 0 0 1px #185ebc}
.cards strong{font-size:16px}
.switches,.legend,.list{display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;margin:0}
.switches label{display:flex;align-items:center;gap:6px}
.switches button,.list button{font:inherit;color:#1659a1;background:white;border:1px solid #cedbee;border-radius:6px;padding:6px 10px;cursor:pointer}
.legend{font-size:12px;color:#506987}
.legend i{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:5px}.purple{background:#8b5cf6}
.list{gap:8px;max-height:240px;overflow:auto}
.list button{text-align:left}.list button.active{border-color:#e11d48;background:#fff1f3;color:#9f1239}
.list button:disabled{opacity:.6;cursor:default}
.list small{display:block;margin-top:3px;color:#617995}
.overview :deep(.route-map-panel:not(.expanded) .baidu-route-map){height:min(68vh,680px)}
h4{margin:12px 0 8px}
p{margin:0}
summary{cursor:pointer;color:#185ebc;margin-bottom:8px}
.warn{color:#b54708}
</style>
