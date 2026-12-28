<template>
 <section class="trip-plan">
  <header>
   <div><h3>未来 30 天统一规划 · {{work.params.carCodes.join('、')}}</h3>
    <p>按「作业规律」中的规划频次排任务，每趟共用一条顺序。每日点先排，其他点只在执行日计入路程。</p>
   </div>
   <button v-if="running" @click="stop">停止计算</button>
   <button v-else class="primary" @click="generate" :disabled="!!preview.error||checking||testing">{{options.road?'按百度道路优化':'直线试排'}}</button>
  </header>
  <div class="tools" v-if="work.libraryId">
   <button :disabled="checking||running" @click="checkWindows">{{checking?'正在核对…':'核对点位库时间窗'}}</button>
   <span v-if="notice" class="warn">{{notice}}</span>
   <template v-if="changes.length">
    <strong class="warn">{{changes.length}} 个位置的时间窗有更新，当前方案仍按旧值显示。</strong>
    <button class="primary" :disabled="checking||running" @click="syncWindows">应用最新时间窗（{{chosen.length}}）</button>
    <div class="changes">
     <label v-for="c in changes" :key="c.local.key"><input v-model="chosen" type="checkbox" :value="c.local.key">
      {{c.local.name}}　{{c.from}} → {{c.to}}</label>
    </div>
    <small>仅替换勾选位置在本方案中的时间设置，其他手动调整不变。应用后请重新计算。</small>
   </template>
  </div>
  <fieldset :disabled="running">
   <label>首日<input type="date" v-model="options.start"></label>
   <label>发车<input type="time" v-model="options.departure"></label>
   <label>出发与收车<select v-model="options.base"><option value="">请选择车队</option><option v-for="r in bases" :value="r.key" :key="r.key">{{r.name}}</option></select></label>
   <label>每趟卸料<select v-model="options.dump"><option value="">请选择卸料点</option><option v-for="r in dumps" :value="r.key" :key="r.key">{{r.name}}</option></select></label>
   <label>距离依据<select v-model="options.road"><option :value="false">直线试排</option><option :value="true">百度道路</option></select></label>
   <label v-if="!options.road">试排速度 km/h<input type="number" min="1" v-model.number="options.speed"></label>
   <label>至少出现（天）<input type="number" min="1" v-model.number="options.minDays"></label>
  </fieldset>
  <details v-if="!actual&&options.start&&options.minDays>0" class="preview">
   <summary>查看未来 30 天任务</summary>
   <div class="days">
    <button v-for="d in calendar" :key="d.day" :class="{active:d===taskDay}" @click="date=d.day">
     {{d.day.slice(5)}} 周{{weekNames[d.week]}} · {{d.count}} 次
    </button>
   </div>
   <template v-if="taskDay">
    <p>{{taskDay.day}} · {{taskDay.tasks.length}} 个位置 · {{taskDay.count}} 次 · 桶容量合计 {{Math.round(taskDay.volume).toLocaleString()}} L · 作业约 {{Math.round(taskDay.minutes)}} 分钟（不含行驶）{{taskDay.missing?' · 部分资料缺失，仅合计已知值':''}}</p>
    <div class="notes"><span v-for="t in taskDay.tasks" :key="t.key">{{t.name}} × {{t.count}}</span></div>
   </template>
  </details>
  <p v-if="preview.error" class="warn">{{preview.error}}</p>
  <template v-else>
   <p>{{mainCount}} 个每日任务 · {{draft.slots.length-mainCount}} 个按日插入任务 · {{draft.slots.filter(s=>!s.confirmed).length}} 个使用建议频次。已确认的频次不受天数门槛限制。</p>
   <details v-if="draft.excluded.length||draft.warnings.length"><summary>未排入 {{draft.excluded.length}} 个位置 · {{draft.warnings.length}} 项提示</summary>
    <div class="notes"><span v-for="x in [...draft.excluded,...draft.warnings]" :key="x">{{x}}</span></div>
   </details>
   <p v-if="options.road" class="warn">最多 {{pairCount}} 个有向点对。新道路和折线存入数据库，旧浏览器缓存仍可复用，缺少的折线按查看日期补算。缺少道路结果时停止计算。</p>
   <p v-else>直线距离仅用于试排。道路里程和道路耗时请切换到百度道路。</p>
  </template>
  <button v-if="(running||testing)&&roadState&&['running','paused'].includes(roadState.state)" @click="pauseRoads">{{roadState.state==='paused'?'继续道路任务':'暂停道路任务'}}</button>
  <p v-if="running" role="status">{{progress}}</p>
  <p v-if="error" class="warn" role="alert">{{error}}</p>
  <p v-if="saved&&!plan" class="warn">作业数据或参数已变更，请重新计算。上次结果仍随原方案保留。</p>
  <template v-if="plan&&!actual">
   <p v-if="!plan.version" class="warn">当前显示旧版计算结果。请重新优化，以便提前安排其他收运任务，减少等候。</p>
   <div class="metrics">
    <div>{{period}}经验顺序<b>{{km(beforeTotal)}} km</b></div>
    <div>{{period}}优化顺序<b>{{km(afterTotal)}} km</b></div>
    <div>{{diff>=0?'减少':'增加'}}{{options.road?'道路':'直线'}}里程<b>{{km(Math.abs(diff))}} km</b></div>
    <div>{{period}}等待（分）<b>{{waiting(before,plan.baseline)}} → {{waiting(after,plan.optimized)}}</b></div>
    <div>约束冲突（次）<b>{{before?.problems??plan.baseline.issues}} → {{after?.problems??plan.optimized.issues}}</b></div>
   </div>
   <p><span v-if="plan.version">优先满足约束，再综合比较里程、行驶时间与等待时间。</span>两套顺序按相同的未来 30 天任务测算，经验顺序取历史常见趟次和趟内相对位置中位数。未计入加油、清洗等临时停靠，未校验载重。</p>
   <p v-if="plan.optimized.issues" class="warn">仍有冲突，仅供复核。选择标有 ⚠ 的日期查看原因。</p>
  </template>
  <div class="tools">
   <button :disabled="!plan" :class="{active:!actual&&original}" @click="actual=false;original=true">规划前 · 经验模板</button>
   <button :disabled="!plan" :class="{active:!actual&&!original}" @click="actual=false;original=false">规划后 · 统一模板</button>
   <template v-if="plan&&!actual">
    <button @click="download">导出 30 天顺序 CSV</button>
    <small>点击页面上方“保存作业方案”可保留本次结果。</small>
   </template>
  </div>
  <details class="preview" @toggle="actual=$event.target.open" :open="actual">
   <summary>高级 · 将未来统一模板套回历史作业日</summary>
  </details>
  <template v-if="actual">
   <div class="tools">
    <select v-if="work.params.carCodes.length>1" v-model="historyCar" aria-label="历史车辆">
     <option v-for="c in work.params.carCodes" :key="c">{{c}}</option>
    </select>
    <strong>统一模板回测 · {{work.params.startDate}} 至 {{work.params.endDate}}</strong>
    <button v-if="testing" @click="cancelTest">停止回测</button>
    <button v-else class="primary" :disabled="running||!plan||!options.road" @click="runTest">{{report?'重新回测':'计算历史里程'}}</button>
    <span v-if="!plan||!options.road">先按百度道路优化，再用历史任务回测。</span>
    <span role="status">{{testMessage}}</span>
   </div>
   <template v-if="report">
    <div class="metrics">
     <div>{{totals.gpsGaps?'GPS 估算':'GPS 实走'}} · {{totals.gpsDays}} / {{record?1:report.length}} 天<b>{{distance(totals.gps)}}</b>
      <small v-if="gpsCaption(totals)">{{gpsCaption(totals)}}</small>
      <small v-else-if="record&&totals.notes[0]?.note">{{totals.notes[0].note}}{{totals.notes[0].note.includes('或存在跳点')?'，请重新回测':''}}</small></div>
     <div>司机顺序 · 百度 {{totals.roadDays}} 天<b>{{distance(totals.actual)}}</b></div>
     <div>经验顺序 · 百度<b>{{distance(totals.experience)}}</b></div>
     <div>优化顺序 · 百度<b>{{distance(totals.optimized)}}</b></div>
     <div>较实际顺序{{totals.actual>=totals.optimized?'减少':'增加'}}<b>{{totals.roadDays?distance(Math.abs(totals.actual-totals.optimized)):'—'}}</b></div>
    </div>
    <p>{{record?.day||'全周期'}} · GPS 有效 {{totals.gpsDays}} 天 · 三种道路顺序可比 {{totals.roadDays}} 天 · {{totals.unmatched||0}} 次收运未匹配同趟模板，保留原位。</p>
    <details><summary>查看回测口径{{totals.notes.length?'及里程说明（'+totals.notes.length+' 天）':''}}</summary>
     <p>{{circuitRule}}{{gpsRule}}道路按库内坐标计算，任一路段缺失则当天三种道路里程均不计。</p>
     <p>沿用当天任务和分趟，固定车队、卸料站、辅助停靠和未匹配位置，其余按已有模板调序。仅比较路程，未重验时间窗和载重。保存作业方案可保留回测。</p>
     <div v-for="n in totals.notes" :key="n.day">{{n.day}} {{n.note}} {{n.roadNote}}</div>
    </details>
   </template>
   <div class="days">
    <button v-if="report" :class="{active:!record}" @click="historyDate='all'">全周期</button>
    <button v-for="d in history" :key="d.day" :class="{active:d===record,'gps-missing':missing.has(d.day)}" :disabled="!!d.status"
     :title="missing.has(d.day)?d.day+' · GPS 未计入 · '+missing.get(d.day):d.status||d.day+' · '+d.items.length+' 次访问'" @click="historyDate=d.day">{{d.day.slice(5)}}{{missing.has(d.day)?' ⚠':''}}</button>
   </div>
   <template v-if="report&&!record">
    <WorkGpsWarning :missing="missing" @select="historyDate=$event"/>
    <p v-if="paired.gpsDays">同日对比（{{paired.gpsDays}} 天）　{{paired.gpsGaps?'GPS 估算':'GPS 实走'}} <b>{{distance(paired.gps)}}</b> {{gpsCaption(paired)}}　司机顺序 {{distance(paired.actual)}}　经验顺序 {{distance(paired.experience)}}　优化顺序 {{distance(paired.optimized)}}</p>
    <p>按百度道路比较，优化后少走 {{paired.shorter}} 天，多走 {{paired.longer}} 天。点击日期查看当天路线。单位为公里。</p>
    <div class="daily-compare">
     <table>
      <thead><tr><th>作业日</th><th>GPS 里程</th><th>司机顺序</th><th>经验顺序</th><th>优化顺序</th><th>优化相对司机顺序</th><th>说明</th></tr></thead>
      <tbody><tr v-for="d in report" :key="d.day">
       <td><button @click="historyDate=d.day">{{d.day}}</button></td>
       <td><strong>{{kmCell(d.gps)}}</strong></td><td>{{kmCell(d.actual)}}</td>
       <td>{{kmCell(d.experience)}}</td><td>{{kmCell(d.optimized)}}</td>
       <td :class="{better:d.optimized<d.actual,warn:d.optimized>d.actual}">{{changeLabel(d.optimized-d.actual)}}</td>
       <td>{{[d.note,d.roadNote].filter(Boolean).join(' · ')}}</td>
      </tr></tbody>
     </table>
    </div>
   </template>
   <p v-else-if="!record">没有有效作业日。</p>
   <p v-else-if="!record.items.length">{{record.day}} 没有已归属的停车记录。</p>
   <template v-else>
    <div class="daily">
     <strong>{{record.day}} · {{record.items.length}} 站（含补站） · {{route.count}} 次推断收运</strong>
     <span>{{route.hasDump?'按卸料记录分趟':'未识别到卸料，按全天展示'}} · 北京时间</span>
     <button @click="emit('open-day',record.day,historyCar,false)">查看当日明细与 GPS</button>
    </div>
    <article v-for="trip in route.trips" :key="trip.number">
     <header><strong>{{route.hasDump?'第 '+trip.number+' 趟':'全天'}}</strong><span>{{trip.count}} 次推断收运</span></header>
     <div class="path">
      <button v-for="v in trip.items" :key="v.id" :class="{aux:v.type!=='collect',focused:selected===v.id}"
       @click="selected=v.id;historyMap?.focusHotspot(v.id)">
       <b>{{v.id}}　{{v.name}}</b>
       <small>{{types[v.type]}} · <template v-if="v.synthetic">道路补站</template><template v-else>{{localTime(v.start)}}–{{localTime(v.end)}}</template></small>
      </button>
     </div>
    </article>
    <p v-if="!route.markers.length">部分停车缺少有效坐标，无法绘制完整顺序。</p>
    <template v-else>
     <label class="road-toggle" v-if="route.markers.length>1"><input type="checkbox" v-model="historyRoad">按实际顺序绘制百度推荐道路（缺少的路段将补算，非 GPS 轨迹）</label>
     <WorkRoadMap v-if="historyRoad&&route.markers.length>1" :key="historyCar+record.day" :api="api"
      :markers="route.markers" :stops="route.markers.slice(1)" label="实际顺序" :selected="selected" @select="selected=$event"/>
     <ParkingMap v-else sequence ref="historyMap" :groups="route.markers" :links="route.links" :selected="selected"
      @select="selected=$event" @clear-selection="selected=''"/>
    </template>
   </template>
  </template>
  <template v-else-if="plan">
   <div class="days">
    <button :class="{active:!day}" @click="date=''">全周期</button>
    <button v-for="d in result.days" :key="d.day" :class="{active:d.day===date}" @click="date=d.day">{{d.day.slice(5)}}{{d.problems?' ⚠':''}}</button>
   </div>
   <div v-if="day" class="daily">
    <strong>{{day.day}} · {{day.stops.filter(x=>x.index<draft.slots.length).length}} 次收运 · 经验 {{km(before.meters)}} km → 优化 {{km(after.meters)}} km</strong>
    <span v-if="day.stops.length">当日等待 {{Math.ceil(day.stops.reduce((n,x)=>n+(x.waiting||0),0)/60)}} 分 · 预计 {{clock(day.stops.at(-1).arrival)}} 回场</span>
    <span v-else>当天无收运任务</span>
   </div>
   <p>蓝色为每日主线，绿色为按日插入，灰色为当天跳过。选择日期后按当日顺序编号（含卸料），显示预计开始作业时间。</p>
   <article v-for="(trip,index) in trips" :key="trip.number">
    <header><strong>第 {{trip.number}} 趟　{{index?draft.dump.name:draft.base.name}} → {{draft.dump.name}}</strong>
     <span>{{trip.enabled.length}} 个任务 <template v-if="day">· 桶容量合计 {{trip.liters.toLocaleString()}} L{{trip.missing?'（部分未配置）':''}}</template>{{day&&trip.end?' · '+clock(trip.end.arrival)+' 卸料':''}}</span>
    </header>
    <div class="path">
     <button v-for="item in trip.items" :key="item.s.id" :class="{extra:!item.s.daily,off:!item.on,bad:item.stop?.alerts?.length,focused:day&&String(item.rank)===selected}"
      @click="focus(item)" :title="item.s.frequency+' · 历史到访 '+item.s.support+' 天'">
      <b>{{item.rank}}　{{item.s.name}}{{item.s.n>1?' · 第'+item.s.n+'次':''}}</b>
      <small>{{item.s.frequency}}{{item.stop?' · '+clock(item.stop.arrival):''}}{{item.stop?.waiting>0?' · 等待 '+Math.ceil(item.stop.waiting/60)+' 分':''}}</small>
      <small v-if="item.stop?.alerts?.length">{{item.stop.alerts.join('、')}}</small>
     </button>
    </div>
   </article>
   <p v-if="!day">全周期包含交替点。选择日期后查看各趟的桶容量合计。</p>
   <p>末趟卸料后返回 {{draft.base.name}}。</p>
   <WorkRoadMap v-if="day?.stops.length && options.road" :key="date+'-'+original+'-'+renderVersion"
    :markers="markers" :stops="day.stops" :api="api" :selected="selected" @select="selected=$event"
    :label="original?'经验顺序':'优化顺序'"/>
   <div v-else-if="day?.stops.length">
    <p>按当天访问顺序连线示意，线段不代表实际道路。{{selectedName}}</p>
    <ParkingMap sequence :groups="markers" :selected="selected" :links="links" @select="selected=$event" @clear-selection="selected=''"/>
   </div>
  </template>
 </section>
</template>
<script setup>
import {windowChanges,applyWindows} from '../workWindowSync.js'
import {computed,onBeforeUnmount,onMounted,ref,watch} from 'vue'
import ParkingMap from './ParkingMap.vue'
import WorkRoadMap from './WorkRoadMap.vue'
import WorkGpsWarning from './WorkGpsWarning.vue'
import {gpsRule,gpsCaption,missingGps} from '../workGpsMileage.js'
import {backtest,mileageSummary,pairedMileage} from '../workBacktest.js'
const renderVersion=ref(0)
import {weekNames} from '../workSchedule.js'
import {buildDraft,defaults,previewTasks} from '../workRouteDraft.js'
import {costs,pairs} from '../workRoadCosts.js'

const props=defineProps({work:Object,stats:Object,api:Function})
import {circuitDays,circuitRule} from '../workCircuit.js'
import {actualRoute} from '../workActualRoute.js'
import {types} from '../workAnalysis.js'
const emit=defineEmits(['save-plan','open-day'])
const actual=ref(false),historyDate=ref(''),historyCar=ref(props.work.params.carCodes[0])
const historyMap=ref(),historyRoad=ref(false)
const history=computed(()=>circuitDays(props.work,props.stats,historyCar.value,options.value))
const record=computed(()=>historyDate.value==='all'&&report.value?null:history.value.find(d=>!d.status&&d.day===historyDate.value)
 ||history.value.find(d=>d.items.length)||history.value.find(d=>!d.status))
const route=computed(()=>actualRoute(record.value?.items||[]))
const localTime=t=>new Date(t).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})
const saved=computed(()=>props.work.tripPlan)
const options=ref({...defaults(props.work,props.stats),...saved.value?.options})
const bases=computed(()=>props.stats.rows.filter(r=>r.type==='base'))
const dumps=computed(()=>props.stats.rows.filter(r=>['station','disposal'].includes(r.type)))
const preview=computed(()=>{
 try{return {draft:buildDraft(props.work,props.stats,options.value)}}
 catch(e){return {error:e.message}}
})
const draft=computed(()=>preview.value.draft)
const pairCount=computed(()=>pairs(draft.value).length)
const mainCount=computed(()=>draft.value.slots.filter(s=>s.daily).length)
const signature=computed(()=>JSON.stringify(draft.value))
const plan=computed(()=>saved.value?.signature===signature.value?saved.value?.result:null)
const testKey=computed(()=>JSON.stringify(['circuit-v1',historyCar.value,history.value.map(d=>[d.day,d.status,d.items.map(v=>[v.key,v.type,v.start,v.end,v.trip])]),
 props.stats.rows.map(r=>[r.key,r.longitude,r.latitude])]))
const report=computed(()=>plan.value&&saved.value?.replay?.key===testKey.value?saved.value.replay.days:null)
const missing=computed(()=>missingGps(report.value||[]))
const paired=computed(()=>pairedMileage(report.value))
const kmCell=m=>Number.isFinite(m)?(m/1000).toFixed(3):'—'
const changeLabel=m=>!Number.isFinite(m)?'—':m===0?'持平':(m>0?'多走 ':'少走 ')+kmCell(Math.abs(m))
const totals=computed(()=>mileageSummary(report.value,record.value?.day))
const distance=m=>Number.isFinite(m)?km(m)+' km':'—'
const testing=ref(false),testMessage=ref('')
let testRequest
function cancelTest(){
 testRequest?.abort()
 testRequest=null
 testing.value=false
 testMessage.value=''
}
watch([testKey,plan],cancelTest)
onBeforeUnmount(cancelTest)
async function runTest(){
 cancelTest()
 const request=testRequest=new AbortController()
 testing.value=true
 try{
  const days=await backtest(history.value,props.work.params,historyCar.value,props.stats.rows,draft.value,plan.value,
   props.api,request.signal,msg=>{if(testRequest===request)testMessage.value=msg},undefined,j=>{if(testRequest===request)testMessage.value=roadStatus(j)})
  if(testRequest!==request)return
  historyDate.value='all'
  emit('save-plan',{...saved.value,replay:{key:testKey.value,days}})
  testMessage.value=''
 }catch(e){if(testRequest===request)testMessage.value=e.message}
 finally{if(testRequest===request)testing.value=false}
}
const running=ref(false),progress=ref(''),error=ref(''),original=ref(false),date=ref(''),selected=ref('')
const calendar=computed(()=>previewTasks(props.stats.rows,options.value.start,options.value.minDays))
const taskDay=computed(()=>calendar.value.find(d=>d.day===date.value)||calendar.value[0])
const library=ref(null),checking=ref(false),notice=ref(''),chosen=ref([])
const changes=computed(()=>windowChanges(props.work,library.value))
let disposed=false
async function checkWindows(){
 if(!props.work.libraryId)return true
 checking.value=true;notice.value=''
 try{
  const data=await props.api('/api/work-libraries/'+props.work.libraryId)
  if(disposed||data.id!==props.work.libraryId)return false
  library.value=data
  chosen.value=changes.value.map(c=>c.local.key)
  return !changes.value.length
 }catch{
  notice.value='未能核对点位库，当前使用方案时间窗。'
  return false
 }finally{checking.value=false}
}
function syncWindows(){
 if(!chosen.value.length)return
 applyWindows(changes.value.filter(c=>chosen.value.includes(c.local.key)))
 chosen.value=[]
 notice.value='时间窗已应用，请重新计算并保存作业方案。'
}
onMounted(checkWindows)
const roadState=ref(null)
function roadStatus(job){
 roadState.value=job
 return '道路 '+job.total+' · 复用 '+job.reused+' · 新增 '+job.done+' · 失败 '+job.failed+' · 剩余 '+job.remaining
}
async function pauseRoads(){
 const task=roadState.value
 try{Object.assign(task,await props.api('/api/work-od/jobs/'+task.id+'?pause='+(task.state!=='paused'),{method:'PUT'}))}
 catch(e){error.value=e.message}
}
let controller,worker
function stop(){
 controller?.abort()
 worker?.terminate()
 worker=null
 controller=null
 running.value=false
}
onBeforeUnmount(()=>{disposed=true;stop()})
watch(signature,()=>{stop();date.value='';error.value=''})
async function generate(){
 if(!await checkWindows()){
  if(disposed||!window.confirm('尚未采用点位库的最新时间窗。确定仍按当前方案计算吗？'))return
 }
 if(disposed||!draft.value)return
 stop()
 const request=new AbortController()
 const input=signature.value
 const snapshot=JSON.parse(input)
 controller=request
 running.value=true;error.value='';progress.value='准备距离矩阵…'
 try{
  const matrix=await costs(snapshot,props.api,request.signal,(n,total,online)=>{
   progress.value='道路点对 '+n+' / '+total+' · 本次补算 '+online
  },undefined,j=>{if(controller===request)progress.value=roadStatus(j)})
  if(controller!==request)return
  progress.value='正在优化各趟顺序，按 30 天任务比较总成本…'
  worker=new Worker(new URL('../workRouteWorker.js',import.meta.url),{type:'module'})
  worker.onmessage=({data})=>{
   if(controller!==request)return
   if(data.error)error.value=data.error
   else if(signature.value===input){
    emit('save-plan',{signature:input,options:snapshot.options,result:data.result})
    renderVersion.value++;actual.value=false;original.value=false;date.value=''
   }
   stop()
  }
  worker.onerror=e=>{if(controller===request){error.value=e.message||'路线计算失败';stop()}}
  worker.postMessage({draft:snapshot,matrix})
 }catch(e){if(controller===request){error.value=e.message;stop()}}
}
const km=m=>(m/1000).toFixed(2)
const clock=t=>(t>=86400?'次日 ':'')+new Date(t*1000).toISOString().slice(11,16)
const period=computed(()=>day.value?'当日':'30 天')
const waiting=(d,total)=>Math.round((d?d.stops.reduce((n,x)=>n+(x.waiting||0),0):total.wait)/60)
const beforeTotal=computed(()=>before.value?.meters??plan.value.baseline.distance)
const afterTotal=computed(()=>after.value?.meters??plan.value.optimized.distance)
const diff=computed(()=>beforeTotal.value-afterTotal.value)
const result=computed(()=>original.value?plan.value.baseline:plan.value.optimized)
const day=computed(()=>result.value.days.find(d=>d.day===date.value))
const before=computed(()=>plan.value.baseline.days.find(d=>d.day===date.value))
const after=computed(()=>plan.value.optimized.days.find(d=>d.day===date.value))
const nodes=computed(()=>[...draft.value.slots,draft.value.base,draft.value.dump])
const trips=computed(()=>{
 const groups=new Map()
 const order=original.value?plan.value.original:plan.value.order
 order.forEach((k,i)=>{
  const s=nodes.value[k],position=day.value?.stops.findIndex(x=>x.index===k)
  const stop=day.value?.stops[position]
  if(!groups.has(s.trip))groups.set(s.trip,[])
  groups.get(s.trip).push({s,k,rank:day.value?(stop?position+1:'—'):i+1,on:!day.value||!!stop,stop})
 })
 return [...groups].map(([number,items])=>{
  const enabled=items.filter(t=>t.on)
  const end=day.value?.stops.find(x=>x.trip===number&&x.index===draft.value.slots.length+1)
  return {number,items,enabled,end,liters:enabled.reduce((sum,t)=>sum+(t.s.volume||0),0),missing:enabled.some(t=>!t.s.volume)}
 })
})
watch([date,original,actual,historyDate,historyCar],()=>{selected.value=''})
const markers=computed(()=>[draft.value.base,...day.value.stops.map(s=>nodes.value[s.index])].map((p,i)=>({
 ...p,title:p.name,id:String(i),color:p.daily===undefined?'#c65b06':p.daily?'#195fb8':'#008568'
})))
const links=computed(()=>markers.value.slice(1).map((g,i)=>({p:markers.value[i],g})))
const selectedName=computed(()=>markers.value.find(m=>m.id===selected.value)?.title)
function focus(item){
 if(!day.value)return
 const i=day.value.stops.findIndex(x=>x.index===item.k)
 selected.value=i<0?'':String(i+1)
}
function download(){
 const rows=[['日期','口径','距离依据','趟次','当日顺序','位置','预计开始作业','累计公里','提示']]
 for(const d of result.value.days){
  const head=[d.day,original.value?'经验':'优化',options.value.road?'百度道路':'直线试排']
  if(!d.stops.length){rows.push([...head,'','','无任务']);continue}
  rows.push([...head,1,0,draft.value.base.name,options.value.departure,0])
  d.stops.forEach((x,i)=>rows.push([...head,x.trip,i+1,nodes.value[x.index].name,clock(x.arrival),km(x.meters),x.alerts?.join('、')||'']))
 }
 const quote=x=>'"'+String(x).replace(/^[=+@\-]/,"'$&").replaceAll('"','""')+'"'
 const csv=rows.map(row=>row.map(quote).join(',')).join('\r\n')
 const a=document.createElement('a')
 a.download='分趟顺序-'+options.value.start+'.csv'
 a.href=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}))
 a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
</script>
<style scoped>
.preview summary{color:#185ebc}
.preview .notes span{background:#edf4fc;padding:5px;border-radius:4px}
.changes{display:grid;gap:6px;max-height:160px;overflow:auto;width:100%}
.changes label{display:flex;align-items:center;gap:6px}
.daily-compare{overflow:auto;max-height:56vh;font-variant-numeric:tabular-nums}
.daily-compare table{width:100%;border-spacing:0;white-space:nowrap}
.daily-compare th,.daily-compare td{text-align:right;padding:6px 12px;border-bottom:1px solid #e0e9f2}
.daily-compare th{position:sticky;top:0;background:#edf4fc}
.daily-compare tr>:first-child,.daily-compare tr>:last-child{text-align:left}
.daily-compare tr:hover{background:#f3f7fc}
.daily-compare button{border:0;background:transparent;padding:3px 0}
.better{color:#00765f}
.trip-plan{color:#244466;font-size:13px}
header,fieldset,.days,.tools,.daily,.notes,.path{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:12px 0}
header{justify-content:space-between}
fieldset{border:0;padding:0}
label{display:grid;gap:5px}
input,select,button{font:inherit;color:#1659a1;background:white;border:1px solid #cedbee;padding:7px;border-radius:6px}
input[type=number]{width:85px}
button,summary{cursor:pointer}
button:disabled{opacity:.5}
button.active,button.primary{color:white;background:#185ebc}
.metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:10px;margin-top:12px}
.metrics div,article{padding:12px;border-radius:8px;background:#f3f7fc;margin-bottom:10px}
.metrics b{display:block;font-size:19px;margin-top:6px}
.path button{text-align:left;background:#e3efff}
.road-toggle{display:flex;align-items:center;margin:10px 0}.path button.aux{color:#994000;background:#fff2df;border-color:#f7ce9d}
.path button.extra{background:#e2f6ef;color:#08725e;border-color:#afe4cf}
.path button.off{background:#f9fafb;color:#98a2b0;border-color:#e1e5ec}
.path button.bad,.warn,summary{color:#b54708}
.path button.focused{outline:2px solid #2468d4}.path button.bad{border-color:#eb9a52}
small{display:block;margin-top:4px}
article header{margin-top:0}.path{margin-bottom:0}
button.gps-missing{background:#ffedac;color:#663900;border-color:#e6b539;box-shadow:none}
button.gps-missing.active{box-shadow:inset 0 0 0 2px #185ebc}
</style>
