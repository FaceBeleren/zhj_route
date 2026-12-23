<template>
 <section class="schedule">
  <div class="tools">
   <strong>未来 30 天</strong><input aria-label="日历开始日期" type="date" v-model="start">
   <span>已确认 {{confirmed}} · 建议 {{rows.length-confirmed-unresolved}} · 待定 {{unresolved}}</span>
   <button @click="confirmHistory">确认全部历史建议</button>
  </div>
  <p>按实际位置排任务，沿用历史相位。预览包含建议，待定位置不排入。保存作业方案会保留确认结果，只有点击“同步到点位库”才会跨周期沿用。</p>
  <div class="days">
   <button v-for="d in calendar" :key="d.day" :class="{chosen:d.day===day?.day}" @click="selected=d.day">
    {{d.day.slice(5)}} 周{{weekNames[d.week]}}<b>{{d.count}} 次</b>
   </button>
  </div>
  <template v-if="day">
   <p><b>{{day.day}}　{{day.tasks.length}} 个位置 · {{day.count}} 次</b>　按桶容量估算 {{Math.round(day.volume).toLocaleString()}} L · 服务约 {{Math.round(day.minutes)}} 分钟（不含行驶）{{day.missing?' · '+day.missing+' 个位置资料不全，仅合计已知值':''}}</p>
   <div class="tasks"><button v-for="t in day.tasks" :key="t.key" @click="filter=rows.find(r=>r.key===t.key).name;only=false">{{t.name}} × {{t.count}}{{t.confirmed?'':' · 建议'}}</button></div>
  </template>
  <div class="tools"><input v-model.trim="filter" placeholder="查找收运位置"><button @click="filter='';only=false">全部位置</button><label><input type="checkbox" v-model="only"> 仅未确认</label> {{message}}</div>
  <div class="list">
   <table><thead><tr><th>收运位置</th><th>登记频次</th><th>历史规律</th><th>规划频次</th><th>操作</th></tr></thead>
    <tbody v-for="r in shown" :key="r.key">
     <tr><td>{{r.name}}</td><td>{{r.configured?r.configured.period+'天'+r.configured.count+'次':'—'}}</td>
      <td>{{r.calendar?.label||'规律不明'}}</td>
      <td>{{scheduleLabel(suggestion(r))}} <small>{{r.schedule?'已确认':validSchedule(suggestion(r))?'建议':''}}</small></td>
      <td><button :disabled="busy" @click="edit(r)">调整</button>
       <button v-if="!r.schedule && validSchedule(suggestion(r))" @click="apply(r,suggestion(r))">确认</button>
       <button v-if="r.libraryPointId && changed(r)" :disabled="busy" @click="sync(r)">同步到点位库</button></td></tr>
     <tr v-if="editing===r.key"><td colspan="5">
      <form class="tools" @submit.prevent="apply(r,draft)">
       <button type="button" v-if="historical(r)" @click="draft=historical(r)">用历史</button>
       <button type="button" v-if="registered(r,r.configured)" @click="draft=registered(r,r.configured)">用登记</button>
       <select v-model="draft.mode"><option value="interval">固定间隔</option><option value="weekly">每周固定</option></select>
       <template v-if="draft.mode==='interval'">每 <input required type="number" min="1" v-model.number="draft.period"> 天，基准日 <input type="date" required v-model="draft.anchor"></template>
       <template v-else><label v-for="i in [1,2,3,4,5,6,0]" :key="i"><input type="checkbox" v-model="draft.weekdays" :value="i">{{weekNames[i]}}</label></template>
       每个作业日 <input type="number" min="1" required v-model.number="draft.count"> 次
       <button :disabled="!validSchedule(draft)">确认频次</button><button type="button" @click="editing=''">取消</button>
       <button type="button" v-if="r.schedule" @click="apply(r,null)">恢复建议</button>
      </form>
     </td></tr>
    </tbody>
   </table>
  </div>
 </section>
</template>
<script setup>
import {computed,ref} from 'vue'
import {shiftDate,weekNames,validSchedule,historical,registered,suggestion,scheduleLabel,makeCalendar} from '../workSchedule.js'
const props=defineProps({work:Object,stats:Object,api:Function})
const start=ref(shiftDate(props.work.params.endDate,1)),selected=ref(''),filter=ref(''),only=ref(false)
const editing=ref(''),draft=ref(null),busy=ref(false),message=ref('')
const rows=computed(()=>props.stats.rows.filter(r=>r.type==='collect'))
const shown=computed(()=>rows.value.filter(r=>r.name.includes(filter.value)&&(!only.value||!r.schedule)))
const confirmed=computed(()=>rows.value.filter(r=>validSchedule(r.schedule)).length)
const unresolved=computed(()=>rows.value.filter(r=>!validSchedule(suggestion(r))).length)
const calendar=computed(()=>makeCalendar(rows.value,start.value))
const day=computed(()=>calendar.value.find(d=>d.day===selected.value)||calendar.value[0])
const point=r=>props.work.points.find(p=>p.key===r.key)
const copy=s=>JSON.parse(JSON.stringify(s))
function edit(r){
 editing.value=r.key
 draft.value=copy(suggestion(r)||{mode:'interval',period:1,weekdays:[],count:1,anchor:start.value})
}
function apply(r,s){
 point(r).schedule=copy(s)
 editing.value=''
}
function confirmHistory(){
 for(const r of rows.value){
  if(!r.schedule&&!r.manual&&!r.useConfig&&validSchedule(historical(r)))apply(r,historical(r))
 }
}
const changed=r=>JSON.stringify(r.schedule||null)!==JSON.stringify(r.savedSchedule||null)
async function sync(r){
 busy.value=true
 message.value=''
 const p=point(r),schedule=copy(p.schedule||null)
 try{
  const url='/api/work-libraries/'+props.work.libraryId
  const original=(await props.api(url)).points.find(x=>x.id===p.libraryPointId)
  if(!original||original.revision!==p.libraryRevision)throw Error('点位库已有更新，请重新匹配后再同步。')
  const saved=await props.api(url+'/points/'+original.id,{method:'PUT',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({revision:original.revision,settings:{...original.settings,schedule}})})
  p.libraryRevision=saved.points.find(x=>x.id===original.id).revision
  p.savedSchedule=schedule
  message.value=r.name+' 的规划频次已同步'
 }catch(e){message.value=e.message}
 finally{busy.value=false}
}
</script>
<style scoped>
.schedule{font-size:13px;color:#244465}
.tools,.tasks{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:12px 0}
.days{display:grid;grid-template-columns:repeat(auto-fit,minmax(88px,1fr));gap:5px}
.days b{display:block;margin-top:5px}
.schedule button,.schedule input,.schedule select{font:inherit;padding:6px;border:1px solid #c7d8ec;border-radius:6px;background:white;color:#1855a4}
.schedule button{cursor:pointer}
.schedule button:hover,.schedule .chosen{background:#1264bd;color:white}
.schedule button:disabled{opacity:.5;cursor:default}
input[type=number]{width:65px}
.list{overflow:auto;max-height:55vh}
table{border-collapse:collapse;width:100%;white-space:nowrap}
td,th{padding:8px;text-align:left;border-bottom:1px solid #e2ecf7}
th{position:sticky;top:0;background:#edf4fc}
small{color:#167763}
</style>
