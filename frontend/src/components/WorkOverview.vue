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
  <p>里程取未来 30 天排班，含当天插入的点{{data.idle?'，不含 '+data.idle+' 个无任务日':''}}。每日主线展示该走法中最常见的每日点顺序，周期和按需路线按执行日连接。分支天数仅适用于当前走法，选日期可看完整路线。</p>
  <div class="switches">
   <label><input type="checkbox" :disabled="!!preview" v-model="layersOn.base"> 每日主线</label>
   <label><input type="checkbox" :disabled="!!preview" v-model="layersOn.periodic"> 周期路线</label>
   <label><input type="checkbox" :disabled="!!preview" v-model="layersOn.low" @change="layersOn.low&&(layersOn.missing=true)"> 低频与按需</label>
   <label><input type="checkbox" :disabled="!!preview" v-model="layersOn.missing"> 未纳入位置（{{data.missing.length}}）</label>
   <label><input type="checkbox" :disabled="!!preview" v-model="layersOn.loose"> 未归属停车（{{data.loose.length}}）</label>
   <label><input type="checkbox" v-model="tags"> 显示频次标签</label>
   <button @click="focus=area()">看收运区</button>
   <button @click="focus=[...area(),draft.base,draft.dump]">看全程</button>
   <span v-if="loading" role="status">正在读取道路 {{progress}}</span>
   <button v-if="loading" @click="stop">停止</button>
   <button v-else-if="straight" @click="load">重试缺少的道路</button>
  </div>
  <div class="link-panel">
   <div class="switches">
    <strong>点位联动</strong>
    <select aria-label="添加联动点位" value="" @change="toggle($event.target.value);$event.target.value=''">
     <option value="">点地图或选择收运点</option>
     <option v-for="p in choices" :key="p.id" :value="p.id" :disabled="ids.includes(p.id)">{{p.name}}{{p.n>1?' · 第'+p.n+'次':''}} · {{displayKind(p)}}</option>
    </select>
    <button v-for="p in chosen" :key="p.id" class="chip" @click="toggle(p.id)">{{p.name}}{{p.n>1?' · 第'+p.n+'次':''}} ×</button>
    <button v-if="ids.length" @click="clear">清除选择</button>
   </div>
   <template v-if="ids.length">
    <div class="switches" role="status">
     <strong v-if="link.matches.length">计划共同收运 {{link.matches.length}} 天 · 全日均 {{(link.mean/1000).toFixed(2)}} km</strong>
     <strong v-else class="warn">当前走法没有全部选中点同日收运的安排</strong>
     <button v-if="view!=='AB'&&plan.branch" @click="mode='AB'">查两种走法</button>
     <button v-for="d in link.matches" :key="d.day" @click="emit('date',d.day)">{{d.day.slice(5)}}</button>
    </div>
    <div v-if="link.matches.length" class="relations">
     <details v-for="g in relations" :key="g.id">
      <summary>{{g.title}} · {{g.items.length}} 站</summary>
      <div class="list"><button v-for="p in g.items" :key="p.id" @click="toggle(p.id)">{{p.name}}</button></div>
     </details>
    </div>
    <div v-if="example" class="switches">
     <label>试算基准日 <select v-model="trialDate"><option v-for="d in link.pool" :key="d.day" :value="d.day">{{d.day}} · {{d.variant===2?'B':'A'}}</option></select></label>
     <template v-if="need.length">
      <button @click="run" :disabled="busy||finding">{{busy?'计算中…':'试算加收 '+need.length+' 站'}}</button>
      <small>保留当天顺序，{{road||need.some(p=>p.kind==='按需')?'按百度道路计算，缺失路段会补算':'按直线试排'}}，不写回方案。</small>
     </template>
     <button v-else @click="emit('date',example.day)">查看当天路线</button>
    </div>
    <p v-if="failure" class="warn" role="alert">{{failure}}</p>
    <div v-if="preview" class="simulation">
     <strong>模拟 {{preview.day}} · 全日 {{(preview.meters/1000).toFixed(3)}} km · {{preview.delta>=0?'增加':'减少'}} {{(Math.abs(preview.delta)/1000).toFixed(3)}} km</strong>
     <button @click="resetTrial">退出试算</button>
     <p v-for="p in preview.visits.filter(x=>x.added)" :key="p.id">第 {{p.trip}} 趟　{{p.prev.name}} → <b>{{p.name}}</b> → {{p.next.name}}</p>
     <p v-if="preview.issues" class="warn">存在 {{preview.issues}} 项冲突，需调整顺序或安排。{{preview.visits.flatMap(p=>p.alerts.map(a=>p.name+' · '+a)).join('，')}}</p>
     <small v-else>已有站点顺序不变，未发现约束冲突。{{draft.options.limit?'':'未校验载重。'}}</small>
    </div>
   </template>
   <small v-else>点选多个位置查看共同收运日。再点一次取消，点日期查看完整走法。</small>
   <p v-if="current" role="status"><strong>{{current.facilityName}}</strong>　{{current.note}}</p>
   <div v-if="hintDay" class="switches low-info">
    <span>{{hintDay.day}} · 低频点逐个试插，优先同小区趟次，按百度道路比较新增里程。缺少的道路会补算。</span>
    <small v-if="hints.some(h=>h.delta<0)">百度分段推荐道路可能比原路段短，里程差仅供参考。</small>
    <template v-if="finding"><span role="status">正在比较插入位置 {{hintProgress}}</span><button @click="cancelHints">停止</button></template>
    <template v-else-if="hintError"><span class="warn">{{hintError}}</span><button @click="findHints">重试</button></template>
    <template v-else>
     <button v-for="h in hints" :key="h.point.id" @click="pick(h.point.id)" :title="h.from.name+' → '+h.point.name+' → '+h.to.name">
      {{h.point.name}} · 第 {{h.trip}} 趟 · {{deltaText(h.delta)}}
     </button>
     <span v-for="p in unavailable" :key="p.id" class="warn">{{p.name}} · {{draft.options.limit&&!p.volume?'缺少桶容量':'无可行插入位置'}}</span>
    </template>
   </div>
  </div>
  <p v-if="straight&&!loading" class="warn">{{straight}} 段缺少百度道路折线，低频点缺失路段不连线，其他缺失段用直线示意。</p>
  <p v-if="!road&&!previewRoad" class="warn">主线为直线试排，低频点插入单独使用百度道路。</p>
  <RouteMapPanel :original-points="[]" :show-original="false" :show-playback="false" :show-optimized-toggle="false"
   :optimized-points="markers" :route-layers="layers" :focus-legend-on-click="true" selectable-markers
   :focus-points="focus" changed-point-color="#e11d48" @select-point="p=>toggle(String(p.facilityId))"/>
  <p class="legend">
   <span v-if="preview">试算路线 · 虚线为新增站点关联路段</span><span v-else>实心为每天收运，彩色空心为周期收运，灰色空心为按需或未纳入点</span><span v-if="!preview">各趟分色，彩色虚线为周期路线，灰色虚线为低频与按需</span>
   <span v-if="view==='AB'">蓝线 A / 橙线 B，紫色点为调序</span>
   <span>灰色空心为未纳入，灰色实心为未归属停车</span><span>红色为选中，浅色为部分同收，灰色为不同收或未排入</span>
  </p>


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
import {linkedDays,roadHints,eligiblePoints,simulate} from '../workLinkedRoutes.js'
import {displayKind,overview,overviewLegs,routeGraph,legKey} from '../workOverview.js'
import {overviewRoads} from '../workRoadCosts.js'
const emit=defineEmits(['date','link'])
const props=defineProps({work:Object,stats:Object,draft:Object,plan:Object,api:Function,filters:Object})
const data=computed(()=>overview(props.work,props.stats,props.draft,props.plan))
const road=computed(()=>props.draft.options.road)
const mode=ref(props.filters?.mode||'A'),selected=ref(props.filters?.ids.at(-1)||'')
const view=computed(()=>data.value.variants.length>1?mode.value:'A')
const tags=ref(props.filters?.tags||false)
const layersOn=reactive({base:true,periodic:false,low:false,missing:true,loose:false,...props.filters?.layers})
const colors=['#1976d2','#f97316','#109b62','#a26908','#0891b2']
const grey='#64748b',faded='#b6c2d0',purple='#8b5cf6',site='#c65b06'

const km=m=>(m/1000).toFixed(1)
const span=(a,b)=>a===b?a:a+'–'+b
const crossingText=c=>c.trips.map(t=>'第 '+t.trip+' 趟 '+t.count+' 天').join(' · ')
function condition(key){
 const b=props.plan.branch
 return b?((key==='B')!==b.inverted?'收':'不收')+'「'+b.name+'」的日期':'所有作业日'
}
const available=computed(()=>eligiblePoints(data.value.missing,props.stats.rows))
const choices=computed(()=>[...props.draft.slots,...available.value])
const ids=ref(props.filters?.ids||[])
const chosen=computed(()=>ids.value.map(id=>choices.value.find(p=>p.id===id)).filter(Boolean))
const link=computed(()=>linkedDays(props.plan.optimized.days,props.draft.slots,view.value,ids.value))
const relations=computed(()=>[['all','每次同收'],['some','部分同收'],['none','从不同收']].map(([id,title])=>({
 id,title,items:props.draft.slots.filter(s=>!ids.value.includes(s.id)&&link.value.relation(s.id)===id)
})))
const trialDate=ref(props.filters?.day||link.value.example?.day||''),preview=shallowRef(null),failure=ref(''),busy=ref(false)
const example=computed(()=>link.value.pool.find(d=>d.day===trialDate.value)||link.value.example)
const need=computed(()=>chosen.value.filter(p=>!link.value.members.get(example.value?.day)?.has(p.id)))
let controller
function resetTrial(){
 controller?.abort();preview.value=null;failure.value='';busy.value=false
}
watch(link,()=>{
 const eligible=link.value.matches.length?link.value.matches:link.value.pool
 if(!eligible.some(d=>d.day===trialDate.value))trialDate.value=link.value.example?.day||''
 resetTrial()
})
watch(trialDate,resetTrial)
watch([link,trialDate,layersOn,tags],()=>{
 emit('link',{mode:mode.value,ids:[...ids.value],day:trialDate.value,layers:{...layersOn},tags:tags.value,
  dates:ids.value.length?link.value.matches.map(x=>x.day):[]})
})
async function run(){
 resetTrial()
 const {signal}=controller=new AbortController()
 busy.value=true
 try{
  const result=await simulate(props.draft,example.value,chosen.value,props.api,signal)
  if(!signal.aborted)preview.value=result
 }catch(e){if(!signal.aborted)failure.value=e.message}
 finally{if(!signal.aborted)busy.value=false}
}
function clear(){ids.value=[];selected.value='';resetTrial()}
function show(key){clear();mode.value=key}
function toggle(id){
 if(!id)return
 const p=choices.value.find(s=>s.id===id)
 if(!p){selected.value=selected.value===id?'':id;return}
 if(ids.value.includes(id)){
  ids.value=ids.value.filter(k=>k!==id);selected.value=ids.value.at(-1)||''
 }else{
  if(p.kind==='按需'){layersOn.low=true;layersOn.missing=true}
  if(displayKind(p)==='周期')layersOn.periodic=true
  ids.value=[...ids.value,id];selected.value=id
 }
}
function pick(id,key){
 if(key)mode.value=key
 if(id.startsWith('missing:'))layersOn.missing=true
 if(id.startsWith('stop:'))layersOn.loose=true
 toggle(id)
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
const branches=computed(()=>graphs.value.flatMap((g,i)=>{
 const variant=i?'B':'A'
 if(view.value!=='AB'&&view.value!==variant)return []
 return g.groups.map((b,j)=>({...b,variant,key:variant+'-'+j}))
}))
const hintDay=computed(()=>layersOn.low&&layersOn.missing&&!preview.value&&available.value.length?example.value:null)
const hints=shallowRef([]),finding=ref(false),hintError=ref(''),hintProgress=ref('')
const unavailable=computed(()=>available.value.filter(p=>!hints.value.some(h=>h.point.id===p.id)))
const deltaText=m=>(m<0?'减少 ':'增加 ')+(Math.abs(m)/1000).toFixed(3)+' km'
let hintRequest
function cancelHints(){
 hintRequest?.abort()
 if(finding.value)hintError.value='已停止比较'
 finding.value=false
}
async function findHints(){
 cancelHints()
 hints.value=[];hintError.value='';hintProgress.value=''
 if(!hintDay.value)return
 const {signal}=hintRequest=new AbortController()
 finding.value=true
 try{
  const found=await roadHints(props.draft,hintDay.value,available.value,props.api,signal,job=>{
   if(!signal.aborted)hintProgress.value=(job.reused+job.done)+' / '+job.total
  })
  if(!signal.aborted)hints.value=found
 }catch(e){if(!signal.aborted)hintError.value=e.message}
 finally{if(!signal.aborted)finding.value=false}
}
watch([hintDay,available],findHints)
onMounted(findHints)
onBeforeUnmount(cancelHints)
const matching=computed(()=>new Set(link.value.matches.map(d=>d.day)))
const linked=computed(()=>ids.value.length>0&&matching.value.size>0)
const tone=(color,ratio)=>ratio===0?'#9aa5b5':ratio===1?color:'#'+color.slice(1).match(/../g).map(x=>Math.round(120+parseInt(x,16)/2).toString(16)).join('')
const colorFor=(i,trip)=>colors[(view.value==='AB'?i:trip-1)%colors.length]
const routes=computed(()=>{
 if(preview.value){
  const {route,visits}=preview.value
  return [...new Set(route.map(l=>l.trip))].map(trip=>({
   key:'trial-'+trip,label:'试算 · 第'+trip+'趟',trip,color:colorFor(0,trip),
   stops:visits.filter(p=>p.trip===trip),
   legs:route.filter(l=>l.trip===trip).map(l=>{
    const added=need.value.find(p=>p.id===l.from.id||p.id===l.to.id)
    const low=l.from.kind==='按需'||l.to.kind==='按需'
    return {...l,color:low?grey:colorFor(0,trip),hint:low,dashed:low||!!added}
   })
  }))
 }
 const all=[]
 data.value.variants.forEach((v,i)=>{
  if(view.value!=='AB'&&v.key!==view.value)return
  const graph=graphs.value[i],base=overviewLegs(v,props.draft)
  for(const t of v.trips){
   const color=colorFor(i,t.trip)
   const legs=[]
   if(layersOn.base)for(const l of base.filter(l=>l.trip===t.trip)){
    legs.push({...l,color:linked.value?faded:color,kind:'base'})
   }
   for(const l of graph.legs){
    if(l.trip!==t.trip)continue
    const n=l.dates.filter(d=>matching.value.has(d)).length
    if(linked.value&&!n)continue
    const low=l.kind==='extra',optional=l.kind==='periodic'
    if(low?!layersOn.low:optional?!layersOn.periodic:!linked.value||!layersOn.base)continue
    legs.push({...l,color:low?grey:linked.value?tone(color,n/matching.value.size):color,dashed:low||optional})
   }
   if((view.value!=='AB'||(example.value?.variant||1)===i+1)){
    for(const h of hints.value.filter(h=>h.trip===t.trip)){
     const style={color:grey,dashed:true,hint:true,trip:t.trip}
     legs.push({...style,from:h.from,to:h.point},{...style,from:h.point,to:h.to})
    }
   }
   all.push({...t,legs,key:v.key+'-'+t.trip,label:(view.value==='AB'?v.key+' · ':'')+'第'+t.trip+'趟',color})
  }
 })
 return all
})
const same=(a,b)=>Number(a.longitude)===Number(b.longitude)&&Number(a.latitude)===Number(b.latitude)
const roads=shallowRef(new Map())
const roadLegs=computed(()=>{
 const all=routes.value.flatMap(r=>r.legs).filter(l=>!same(l.from,l.to))
 return [...new Map(all.map(l=>[legKey(l.from,l.to),l])).values()]
})
const previewRoad=computed(()=>!!preview.value&&need.value.some(p=>p.kind==='按需'))
const missingRoads=computed(()=>roadLegs.value.filter(l=>(road.value||l.hint||l.kind==='extra'||previewRoad.value)&&!roads.value.has(legKey(l.from,l.to))))
const straight=computed(()=>missingRoads.value.length)
const marker=(p,facilityId,label,routeColor,note,extra)=>({facilityId,facilityName:p.name,longitude:p.longitude,latitude:p.latitude,
 overviewOrder:label,routeColor,note,comparisonSelected:ids.value.includes(facilityId)||selected.value===facilityId,...extra})
const siteMarkers=computed(()=>({
 base:marker(props.draft.base,'site:base','车队',site,'出发与收车'),
 dump:marker(props.draft.dump,'site:dump','卸料',site,'每趟卸料')
}))
const pointMarkers=computed(()=>{
 const result=new Map(),moved=new Map(data.value.moved.map(m=>[m.id,m]))
 const crossing=new Map(data.value.crossing.map(c=>[c.id,crossingText(c)]))
 function add(s,color,label,note,hollow=false){
  if(result.has(s.id))return
  if(linked.value&&!preview.value){
   const relation=link.value.relation(s.id)
   color=tone(color,relation==='all'?1:relation==='some'?0.5:0)
   note+=' · '+({all:'每次同收',some:'部分同收',none:'从不同收'})[relation]
  }
  result.set(s.id,marker(s,s.id,label,color,[note,crossing.get(s.id)].filter(Boolean).join(' · '),
    {hollow,hideLabel:hollow&&!tags.value&&!ids.value.includes(s.id)}))
 }
 for(const r of routes.value)r.stops.forEach((s,i)=>{
  const m=!preview.value&&view.value==='AB'&&moved.get(s.id)
  const label=m?'A'+m.a+'→B'+m.b:r.trip+'-'+(i+1)
  add(s,m?purple:r.color,label,(preview.value?'试算':'主线')+'第 '+r.trip+' 趟第 '+(i+1)+' 站 · '+(s.frequency||s.kind||'按需'))
 })
 if(!preview.value)for(const s of data.value.inserted){
  const i=(view.value==='B'||(view.value==='AB'&&!graphs.value[0].visits.has(s.id)))?1:0
  add(s,s.kind==='按需'?grey:colorFor(i,s.trip),s.label,s.label+(!graphs.value[i].visits.has(s.id)?' · 本走法不收':'')+' · 30 天执行 '+s.executed+' 天 · 第 '+s.trip+' 趟',true)
 }
 return result
})
const markers=computed(()=>[siteMarkers.value.base,siteMarkers.value.dump,...pointMarkers.value.values(),
 ...(!preview.value&&layersOn.missing?data.value.missing.filter(m=>m.located).map(m=>{
  const h=hints.value.find(x=>x.point.id===m.id)
  const note=h?' · 建议第 '+h.trip+' 趟 '+h.from.name+' → '+m.name+' → '+h.to.name+' · '+deltaText(h.delta):''
  return marker(m,m.id,'未纳入',grey,'未纳入 · '+m.reason+' · 到访 '+m.active+' 天'+note,{hollow:true,hideLabel:!tags.value})
 }):[]),
 ...(!preview.value&&layersOn.loose?data.value.loose.filter(m=>m.located).map(m=>marker(m,m.id,'停车',grey,m.reason+' · '+m.active+' 天 '+m.count+' 次',{hideLabel:!tags.value})):[])])
const current=computed(()=>markers.value.find(m=>m.facilityId===selected.value))
const layers=computed(()=>routes.value.map(r=>{
 const {base,dump}=siteMarkers.value
 const visible=new Set(r.stops.map(p=>p.id))
 for(const l of r.legs){visible.add(l.from.id);visible.add(l.to.id)}
 if(!preview.value)for(const p of data.value.inserted)if(p.trip===r.trip)visible.add(p.id)
 const points=[...(r.trip===routes.value[0].trip?[base]:[]),dump,...markers.value.filter(p=>visible.has(p.facilityId))]
 const segments=r.legs.map(l=>{
  const path=roads.value.get(legKey(l.from,l.to))
  if((l.hint||l.kind==='extra')&&!path)return null
  return {path:path||[l.from,l.to],pathSource:path?'OD_CACHE':'DIRECT',color:l.color,dashed:!path||l.dashed}
 }).filter(Boolean)
 return {separate:true,key:r.key,label:r.label+' · '+(preview.value?'':'主线 ')+r.stops.length+' 站',color:r.color,points,segments,
  templateReference:r.legs.some(l=>!same(l.from,l.to)&&!roads.value.has(legKey(l.from,l.to)))}
}))
const loading=ref(false),progress=ref('')
let request
function stop(){request?.abort();loading.value=false}
async function load(){
 stop()
 const {signal}=request=new AbortController()
 const legs=missingRoads.value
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
watch(()=>JSON.stringify([previewRoad.value,roadLegs.value.map(l=>legKey(l.from,l.to))]),load)
watch(()=>props.plan,()=>{roads.value=new Map();clear();mode.value='A';focus.value=area();load()})
onBeforeUnmount(()=>request?.abort())
</script>
<style scoped>
.link-panel{background:#f5f9ff;border:1px solid #d9e6f8;border-radius:8px;padding:12px;display:grid;gap:10px;min-width:0}
.link-panel select,.simulation button{max-width:100%;font:inherit;color:#164989;border:1px solid #c6d9ed;padding:5px;background:white;border-radius:5px}
.link-panel .chip{background:#e4efff;border-color:#9fbdea}
.link-panel p,.link-panel details{margin:0}
.link-panel small{color:#506987}
.relations{display:flex;flex-wrap:wrap;gap:8px 24px}
.relations summary{cursor:pointer}
.simulation{padding:10px;background:#e6f6ef;color:#075a43;display:grid;gap:6px;justify-items:start}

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
