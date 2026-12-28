<template>
 <dialog ref="dialog" aria-label="批量调整规划频次">
  <form @submit.prevent="apply">
   <strong>批量调整规划频次 · 已选 {{rows.length}} 个位置</strong>
   <div class="choices">
    <button type="button" v-for="[id,label] in modes" :key="id" :class="{active:source===id}" @click="source=id">{{label}}</button>
   </div>
   <div v-if="source==='target'" class="choices">
    <select v-model="target.mode" aria-label="频次类型"><option value="interval">固定间隔</option><option value="weekly">每周固定</option></select>
    <template v-if="target.mode==='interval'">
     <label>每 <input type="number" min="1" required v-model.number="target.period"> 天</label>
     <label>基准日 <input type="date" required v-model="target.anchor"></label>
    </template>
    <template v-else>
     <label v-for="i in [1,2,3,4,5,6,0]" :key="i"><input type="checkbox" v-model="target.weekdays" :value="i">{{weekNames[i]}}</label>
    </template>
    <label>作业当天 <input type="number" min="1" required v-model.number="target.count"> 次</label>
   </div>
   <p v-if="source==='registered'">分别采用各位置的公司登记频次，隔天收运沿用各自基准日。标有“父点参考”的子位置也会独立排入。</p>
   <p v-if="source==='history'">分别采用各位置的历史到访规律，无法确定具体日期的不会修改。</p>
   <p v-if="source==='target'">全部选中位置使用同一频次和日期。</p>
   <p v-if="source==='reset'">清除已确认的规划频次，恢复系统建议。</p>
   <div class="preview">
    <div v-for="p in preview" :key="p.key">
     <span>{{p.name}} <small v-if="p.parent">父点参考</small></span>
     <span :class="{skip:p.reason}">{{p.reason?'跳过 · '+p.reason:source==='reset'?'恢复建议':scheduleLabel(p.schedule)}}</span>
    </div>
   </div>
   <p>只改本方案。长期沿用请更新点位库。</p>
   <div class="choices">
    <button type="button" @click="dialog.close()">取消</button>
    <button class="active" :disabled="!changes.length">应用到 {{changes.length}} 个位置</button>
   </div>
  </form>
 </dialog>
</template>
<script setup>
import {computed,ref} from 'vue'
import {batchSchedules,scheduleLabel,shiftDate,weekNames} from '../workSchedule.js'
const props=defineProps({rows:Array,work:Object})
const emit=defineEmits(['done'])
const modes=[['registered','用公司登记'],['history','用历史规律'],['target','统一指定频次'],['reset','恢复建议']]
const dialog=ref(),source=ref('registered'),target=ref({})
const preview=computed(()=>batchSchedules(props.rows,source.value,target.value))
const changes=computed(()=>preview.value.filter(p=>!p.reason))
function open(){
 source.value='registered'
 target.value={mode:'interval',period:1,weekdays:[],count:1,anchor:shiftDate(props.work.params.endDate,1)}
 dialog.value.showModal()
}
defineExpose({open})
function apply(){
 const points=new Map(props.work.points.map(p=>[p.key,p]))
 const list=changes.value
 const skipped=preview.value.filter(p=>p.reason).map(p=>p.key)
 for(const item of list)points.get(item.key).schedule=item.schedule
 dialog.value.close()
 emit('done',{count:list.length,skipped})
}
</script>
<style scoped>
dialog{width:min(680px,90vw);border:none;border-radius:12px;padding:22px;color:#204062}
dialog::backdrop{background:#172e5155}
.choices,.preview>div{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.choices{margin-top:14px}
button,input,select{font:inherit;padding:6px 9px;border:1px solid #c7d8ec;background:white;color:#1855a4;border-radius:6px}
input[type=number]{width:62px}
button{cursor:pointer}
.active{background:#145fc4;color:white}
button:disabled{opacity:.45;cursor:default}
.preview{overflow:auto;max-height:42vh;font-size:13px}
.preview>div{justify-content:space-between;padding:8px;background:#f4f8fc;border-bottom:1px solid white}
p,small{font-size:12px;color:#506b88}
.skip{color:#965107}
</style>
