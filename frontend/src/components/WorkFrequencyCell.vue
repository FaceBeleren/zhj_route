<template>
 <button class="frequency" @click="edit(r)" :disabled="busy" title="调整规划频次">
  {{scheduleLabel(suggestion(r))}} <small>{{r.schedule?'已确认':validSchedule(suggestion(r))?'建议':'调整'}}</small>
 </button>
 <button v-if="!r.schedule&&validSchedule(suggestion(r))" :disabled="busy" @click="apply(r,suggestion(r))">确认</button>
 <button v-if="r.libraryPointId&&changed(r)" :disabled="busy" @click="sync(r)">同步到点位库</button>
 <span role="status">{{message}}</span>
 <dialog ref="dialog" aria-label="调整规划频次">
  <strong>{{r.name}} · 规划频次</strong>
  <p>登记 {{r.configured?r.configured.period+'天'+r.configured.count+'次':'未设置'}}　历史 {{r.calendar?.label||'规律不明'}}</p>
  <form v-if="draft" class="tools" @submit.prevent="apply(r,draft)">
       <button type="button" v-if="historical(r)" @click="draft=historical(r)">用历史</button>
       <button type="button" v-if="registered(r,r.configured)" @click="draft=registered(r,r.configured)">用登记</button>
       <select v-model="draft.mode"><option value="interval">固定间隔</option><option value="weekly">每周固定</option></select>
       <template v-if="draft.mode==='interval'">每 <input required type="number" min="1" v-model.number="draft.period"> 天，基准日 <input type="date" required v-model="draft.anchor"></template>
       <template v-else><label v-for="i in [1,2,3,4,5,6,0]" :key="i"><input type="checkbox" v-model="draft.weekdays" :value="i">{{weekNames[i]}}</label></template>
       每个作业日 <input type="number" min="1" required v-model.number="draft.count"> 次
       <button :disabled="!validSchedule(draft)">确认频次</button><button type="button" @click="dialog.close()">取消</button>
       <button type="button" v-if="r.schedule" @click="apply(r,null)">恢复建议</button>
      </form>
  <p>保存作业方案可保留调整。同步到点位库后，下次匹配也会沿用。</p>
 </dialog>
</template>
<script setup>
import {ref} from 'vue'
import {shiftDate,weekNames,validSchedule,historical,registered,suggestion,scheduleLabel} from '../workSchedule.js'
const props=defineProps({r:Object,work:Object,api:Function})
const dialog=ref(),draft=ref(null),busy=ref(false),message=ref('')
const point=r=>props.work.points.find(p=>p.key===r.key)
const copy=s=>JSON.parse(JSON.stringify(s))
function edit(r){
 dialog.value.showModal()
 draft.value=copy(suggestion(r)||{mode:'interval',period:1,weekdays:[],count:1,anchor:shiftDate(props.work.params.endDate,1)})
}
function apply(r,s){
 point(r).schedule=copy(s)
 dialog.value.close()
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
dialog{border:0;border-radius:12px;padding:22px;color:#244465;width:min(540px,85vw);white-space:normal;text-align:left}
dialog::backdrop{background:#152e5060}
.tools{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
button,input,select{font:inherit;padding:5px;border:1px solid #c7d8ec;border-radius:5px;background:white;color:#1855a4}
button{cursor:pointer}
.frequency{border:0;background:transparent}
button:hover{background:#edf5ff}
input[type=number]{width:60px}
small{color:#167763}
</style>
