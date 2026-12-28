<template>
 <section class="comparison">
  <header>
   <strong>按司机当天任务优化</strong>
   <select v-model="car" aria-label="执行车辆" :disabled="busy">
    <option v-for="c in work.params.carCodes" :key="c">{{c}}</option>
   </select>
   <span class="muted">车队出发 → 分趟收运 → 末趟卸料 → 回车队</span>
   <span class="fill"></span>
   <button v-if="busy" @click="stop">{{job?'退出等待（道路继续在后台准备）':'停止计算'}}</button>
   <template v-else>
    <button v-if="current" class="primary" :disabled="!!current.error" @click="run([current])">{{result?'重新优化当天':'优化当天'}}</button>
    <button :class="{primary:!current}" :disabled="!valid.length" @click="run(valid)">逐日优化全周期</button>
   </template>
  </header>
  <div class="bar">
   <label>出发与回场 <select v-model="options.base" :disabled="busy"><option v-for="r in stats.rows.filter(x=>x.type==='base')" :key="r.key" :value="r.key">{{r.name}}</option></select></label>
   <label>缺失卸料补站 <select v-model="options.dump" :disabled="busy"><option v-for="r in stats.rows.filter(x=>['disposal','station'].includes(x.type))" :key="r.key" :value="r.key">{{r.name}}</option></select></label>
   <span v-if="current?.circuit?.added.length" class="muted">道路补站 · {{current.circuit.added.join('、')}}</span>
   <span v-if="current&&result?.issues?.length" class="warn">{{result.issues.join('、')}}有冲突，保留原顺序</span>
  </div>
  <div v-if="job" class="bar" role="status">
   <strong>{{job.state==='paused'?'道路准备已暂停':job.state==='running'?'后台准备道路':'道路准备结束'}}</strong>
   <progress :value="job.reused+job.done" :max="job.total||1"></progress>
   共 {{job.total}} 对 · 已复用 {{job.reused}} · 新增 {{job.done}} · 失败 {{job.failed}} · 剩余 {{job.remaining}}
   <span v-if="job.eta&&job.state==='running'">约 {{Math.ceil(job.eta/60)}} 分钟</span>
   <button v-if="['running','paused'].includes(job.state)" @click="pauseJob">{{job.state==='paused'?'继续准备':'暂停道路任务'}}</button>
   <span v-if="job.state==='running'" class="muted">可关闭页面，返回后再点同一优化按钮接续调序。</span>
  </div>
  <small v-if="roadSummary&&!busy">{{roadSummary}}</small>
  <p v-if="progress"   role="status">{{progress}}</p>
  <p v-if="error" role="alert">{{error}}</p>
  <div class="dates">
   <button :class="{active:!current}" @click="date=''">全周期</button>
   <button v-for="d in days" :key="d.day" :title="missing.has(d.day)?d.day+' · GPS 未计入 · '+missing.get(d.day):d.error||d.result?.error||d.day"
    :class="{active:d===current,done:d.result?.order,'gps-missing':missing.has(d.day)}" @click="date=d.day">{{d.day.slice(5)}}{{missing.has(d.day)?' ⚠':''}}</button>
  </div>
  <WorkGpsWarning v-if="!current" :missing="missing" @select="date=$event"/>
  <div class="cards">
   <article>司机顺序 · 百度 {{summary.count}} 天<b>{{km(summary.before)}}</b></article>
   <article>优化后 · 百度 {{summary.count}} 天<b>{{km(summary.after)}}</b></article>
   <article class="gain">节省里程<b>{{km(summary.saving)}} <small v-if="summary.before">{{(100*summary.saving/summary.before).toFixed(1)}}%</small></b></article>
   <article>{{summary.gpsGaps?'GPS 估算':'GPS 实走'}} · {{summary.gpsDays}} / {{summary.count}} 天<b>{{km(summary.gps)}}</b>
    <small v-if="gpsCaption(summary)">{{gpsCaption(summary)}}</small>
    <small v-else-if="current&&missing.has(current.day)">{{missing.get(current.day)}}{{missing.get(current.day).includes('或存在跳点')?'，请重新优化当天':''}}</small></article>
  </div>
  <div class="bar">
   <span v-if="!current&&missing.size&&paired.count">同日对比（{{paired.count}} 天）　GPS {{km(paired.gps)}}　司机顺序 · 百度 {{km(paired.before)}}　优化后 · 百度 {{km(paired.after)}}　调序节省 {{km(paired.saving)}}</span>
   <span v-if="current">{{current.day}}　{{current.stops.length}} 次访问　{{current.error||result?.error}}</span>
   <span v-else>已计算 {{summary.count}} / {{valid.length}} 个可用作业日 · {{summary.improved}} 天缩短</span>
   <span v-if="!summary.count&&!busy&&!current?.error" class="muted">点击上方优化按钮计算里程。{{current?'当天':'全周期'}}最多 {{pairCount}} 个有向点对，只补算并缓存缺失道路。</span>
   <details>
    <summary>计算说明</summary>
    <p>优化前后按作业点位库坐标和相同的百度道路距离比较，{{circuitRule}}GPS 单独展示有效天数。{{gpsRule}}</p>
    <p>从司机、插入法、局部全排列等顺序出发，尝试单点和连续多点移位、交换、区间反转，沿用历史停靠时长。候选需满足固定趟次、趟内首末及时间窗，预计等待和结束时间不能增加。未校验载重、出入口。无改善时保留原顺序。</p>
    <p>全周期只合计已成功计算的日期。结果会自动保存，点击“保存作业方案”可另存一个版本。</p>
   </details>
   <button v-if="current&&!current.error" @click="emit('open-day',current.day,car,false)">查看当天 GPS</button>
  </div>
  <div v-if="!current" class="scroll">
   <table>
    <thead><tr><th>作业日</th><th>司机顺序</th><th>优化后</th><th>节省</th><th>GPS 里程</th><th>状态</th></tr></thead>
    <tbody><tr v-for="d in days" :key="d.day">
     <td><button @click="date=d.day">{{d.day}}</button></td><td>{{km(d.result?.before)}}</td><td>{{km(d.result?.after)}}</td>
     <td class="gain">{{km(d.result?.before-d.result?.after)}}</td><td>{{km(d.result?.gps)}}</td>
     <td>{{d.error||d.result?.error||(d.result?status(d.result):'未计算')}}</td>
    </tr></tbody>
   </table>
  </div>
  <template v-else-if="!current.error">
   <div v-if="result?.order" class="bar">
    <button :class="{active:!trip}" @click="trip=0">全天</button>
    <button v-for="n in trips" :key="n" :class="{active:trip===n}" @click="trip=n">第 {{n}} 趟</button>
    <b v-if="trip">本趟 {{km(subTotal(result.originalLegs))}} → {{km(subTotal(result.optimizedLegs))}}</b>
    <span>{{status(result)}}</span>
   </div>
   <div class="layout">
    <div class="map">
     <RouteMapPanel v-if="geometry" :original-points="beforePoints" :optimized-points="afterPoints"
      :original-segments="geometry[0]" :optimized-segments="geometry[1]" original-label="司机顺序" optimized-label="优化后"
      selectable-markers @select-point="pick"/>
     <div class="placeholder" v-else-if="mapNote">{{mapNote}} <button v-if="retry" @click="loadMap">重试</button></div>
     <ParkingMap v-else sequence :groups="markers" :links="links" :selected="selected" hint="优化前按访问顺序直连，计算后展示百度道路"
      @select="selected=$event" @clear-selection="selected=''"/>
    </div>
    <div class="scroll" ref="list">
     <table class="orders">
      <thead><tr><th>序号</th><th class="red">司机顺序</th><th class="blue">优化后</th></tr></thead>
      <tbody><tr v-for="i in indices" :key="i" :class="{moved:result?.order&&i!==result.order[i]}">
       <td>{{i+1}}</td>
       <td v-for="(k,col) in [i,result?.order?.[i]]" :key="col">
        <button v-if="k!=null" :data-id="k+1" :class="{active:selected===String(k+1)}" @click="select(k)">
         {{current.stops[k].name}}{{current.stops[k].synthetic?'（补站）':''}}
        </button><span v-else>—</span>
       </td>
      </tr></tbody>
     </table>
    </div>
   </div>
   <small v-if="result?.order">浅蓝行表示顺序有变。点站名高亮同一次访问，地图可单独开关两条道路并回放。</small>
  </template>
 </section>
</template>
<script setup>
import {computed,ref,shallowRef,onBeforeUnmount,watch} from 'vue'
import WorkGpsWarning from './WorkGpsWarning.vue'
import {gpsRule,gpsCaption,missingGps} from '../workGpsMileage.js'
import {circuitDays,circuitOptions,circuitRule} from '../workCircuit.js'
import {dayInput,compareDays,dailySummary,dailyPairs} from '../workDailyOptimize.js'
import {dayRoads} from '../workRoadCosts.js'
import RouteMapPanel from './RouteMapPanel.vue'
import ParkingMap from './ParkingMap.vue'
const props=defineProps({work:Object,stats:Object,api:Function})
const emit=defineEmits(['open-day','save'])
const car=ref(props.work.params.carCodes[0]),date=ref(''),trip=ref(0),selected=ref(''),list=ref()
const busy=ref(false),error=ref(''),progress=ref('')
const geometry=shallowRef(null),mapNote=ref(''),retry=ref(false)
const options=ref(circuitOptions(props.work,props.stats))
watch(()=>props.work,()=>{options.value=circuitOptions(props.work,props.stats)})
const inputs=computed(()=>circuitDays(props.work,props.stats,car.value,options.value).map(d=>{
 const input=dayInput(d,props.stats.rows)
 return {...input,key:car.value+'|'+d.day,signature:JSON.stringify(input)}
}))
const days=computed(()=>inputs.value.map(d=>{
 const saved=props.work.dayComparison?.[d.key]
 return {...d,result:saved?.signature===d.signature?saved.result:null}
}))
const missing=computed(()=>missingGps(days.value))
const paired=computed(()=>dailySummary(days.value.filter(d=>Number.isFinite(d.result?.gps))))
const valid=computed(()=>days.value.filter(d=>!d.error))
date.value=valid.value[0]?.day||''
const current=computed(()=>days.value.find(d=>d.day===date.value))
const pairCount=computed(()=>dailyPairs(current.value?[current.value]:valid.value).length)
const result=computed(()=>current.value?.result)
const summary=computed(()=>dailySummary(current.value?[current.value]:days.value))
const km=m=>Number.isFinite(m)?(m/1000).toFixed(3)+' km':'—'
const status=r=>[r.after<r.before?'已缩短':'保留原顺序',r.incomplete?'部分候选道路缺失':'',...r.issues,r.note].filter(Boolean).join(' · ')
const job=ref(null),roadSummary=ref('')
async function pauseJob(){
 const id=job.value.id
 try{
  const result=await props.api('/api/work-od/jobs/'+id+'?pause='+(job.value.state!=='paused'),{method:'PUT'})
  if(job.value?.id===id)Object.assign(job.value,result)
 }catch(e){error.value=e.message}
}
let request,mapRequest
function stop(){
 request?.abort()
 request=null;busy.value=false;progress.value='';job.value=null
}
async function run(batch){
 stop();roadSummary.value=''
 if(batch.length>1)date.value=''
 const controller=request=new AbortController()
 busy.value=true;error.value=''
 const saved={...props.work.dayComparison}
 try{
  await compareDays(batch,props.work.params,car.value,props.api,controller.signal,
   msg=>{if(request===controller){progress.value=msg;if(msg.startsWith('调序'))job.value=null}},(d,result)=>{
    if(request!==controller)return
    saved[d.key]={signature:d.signature,result}
    emit('save',{...saved})
   },undefined,state=>{
    if(request!==controller)return
    job.value=state
    if(['done','partial'].includes(state.state))roadSummary.value='上次计算 · 道路 '+state.total+' 对，数据库复用 '+state.reused+'，新增 '+state.done+'，失败 '+state.failed
   })
 }catch(e){if(request===controller)error.value=e.message}
 finally{if(request===controller)stop()}
}
const trips=computed(()=>[...new Set(current.value.stops.map(s=>s.trip))])
const indices=computed(()=>current.value.stops.flatMap((s,i)=>!trip.value||s.trip===trip.value?[i]:[]))
const mapIndices=computed(()=>{
 const ids=indices.value
 return ids[0]>0?[ids[0]-1,...ids]:ids
})
const subTotal=legs=>indices.value.reduce((n,i)=>n+(i?legs[i-1]:0),0)
function points(after){
 return mapIndices.value.map(i=>{
  const k=after?result.value.order[i]:i,p=current.value.stops[k]
  return {...p,facilityName:p.name,facilityId:k+1,overviewOrder:i+1,comparisonSelected:selected.value===String(k+1)}
 })
}
const beforePoints=computed(()=>points(false)),afterPoints=computed(()=>points(true))
const markers=computed(()=>beforePoints.value.map(p=>({...p,id:String(p.facilityId),title:p.name})))
const links=computed(()=>markers.value.slice(1).map((g,i)=>({p:markers.value[i],g})))
function select(k){selected.value=selected.value===String(k+1)?'':String(k+1)}
function pick(p){
 select(Number(p.facilityId)-1)
 list.value?.querySelector('[data-id="'+p.facilityId+'"]')?.scrollIntoView({block:'nearest'})
}
async function loadMap(){
 mapRequest?.abort()
 geometry.value=null;mapNote.value='';retry.value=false
 if(!result.value?.order)return
 const controller=mapRequest=new AbortController()
 const paths=[]
 try{
  for(const points of [beforePoints.value,afterPoints.value]){
   mapNote.value='加载'+(paths.length?'优化后':'司机顺序')+'道路…'
   const data=await dayRoads(points,points.slice(1),props.api,controller.signal)
   controller.signal.throwIfAborted()
   if(data.missing.length)throw Error('缺少道路折线 '+data.missing[0])
   paths.push(data.lines.map(l=>({path:l.path,pathSource:'OD_CACHE',distance:l.meters})))
  }
  geometry.value=paths
 }catch(e){if(!controller.signal.aborted){mapNote.value=e.message;retry.value=true}}
}
watch(()=>props.work,stop)
watch([car,options],()=>{date.value=valid.value[0]?.day||''})
watch([date,car,()=>options.value.base,()=>options.value.dump],()=>{trip.value=0})
watch([date,car,trip,result],()=>{selected.value='';loadMap()},{immediate:true})
onBeforeUnmount(()=>{stop();mapRequest?.abort()})
</script>
<style scoped>
.comparison{font-size:13px;color:#19395e}
header,.bar,.dates{display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin:14px 0}
header strong{font-size:17px}
.fill{flex:1}
button,select{padding:7px 10px;background:white;color:#175590;border:1px solid #cadced;border-radius:6px;font:inherit}
button,summary{cursor:pointer}
button:hover,.moved{background:#edf6ff}
button:disabled{opacity:.5}
.dates button{padding:6px 8px}
.done{box-shadow:inset 0 -3px #29a082}
button.active,.primary{background:#155ebd;color:white;border-color:#155ebd}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:10px}
article{background:#f1f5fb;border-radius:10px;padding:14px}
article.gain{background:#e8f8f3}
.gain{color:#087356}
article b{display:block;font-size:23px;margin-top:6px;font-variant-numeric:tabular-nums}
article small{font-size:14px}
.layout{display:grid;grid-template-columns:minmax(0,1.7fr) minmax(360px,1fr);gap:14px;margin-bottom:10px}
.scroll{max-height:590px;overflow:auto}
table{border-spacing:0;width:100%;font-variant-numeric:tabular-nums}
th,td{text-align:left;border-bottom:1px solid #e1ebf4;padding:6px}
th{position:sticky;top:0;background:#f2f6fa}
.orders button{border:none;text-align:left;padding:5px;background:transparent;color:inherit}
.orders button.active{background:#175fae;color:white}
.map{min-width:0}
.placeholder{padding:60px;background:#f4f8fb}
.muted,small{color:#54708d}
.red,[role=alert]{color:#b63832}
.blue{color:#185fc7}
@media(max-width:960px){.layout{grid-template-columns:1fr}}
button.gps-missing{background:#ffedac;color:#663900;border-color:#e6b539;box-shadow:none}
button.gps-missing.active{box-shadow:inset 0 0 0 2px #185ebc}
</style>
