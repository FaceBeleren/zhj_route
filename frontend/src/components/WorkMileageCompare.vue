<template>
 <section class="mileage">
  <details v-if="excluded.size" :open="excluded.has(day)">
   <summary>未纳入对比 · {{excluded.size}} 天<span>{{[...excluded.keys()].map(d=>d.slice(5)).join('、')}}</span></summary>
   <div v-for="[date,reason] in excluded" :key="date" class="excluded">
    <button :class="{selected:day===date}" @click="$emit('select',date)">{{date}}</button>
    <span>{{reason}}</span>
    <WorkStartRepair :item="reviews.find(r=>r.day===date)" :api="api" :params="params" :busy="busy" @change="$emit('repair',$event)"/>
   </div>
  </details>
  <WorkStartRepair v-for="r in reviews.filter(r=>r.patch&&(!day||r.day===day))" :key="r.id"
   :item="r" :api="api" :params="params" :busy="busy" @change="$emit('repair',$event)"/>
  <template v-if="count">
   <div class="caption">{{day||'全周期'}} · 两组对比均采用 {{count}} 个有效作业日<span v-if="gpsCaption(data)"> · {{gpsCaption(data)}}</span></div>
   <div class="grid">
    <div>司机 GPS{{data.gpsGaps?' 估算':' 实走'}}<strong>{{km(data.gps)}}</strong></div>
    <div>司机顺序 · 百度<strong>{{km(before)}}</strong></div>
    <div>优化后 · 百度<strong>{{km(after)}}</strong></div>
    <div v-for="item in comparisons" :key="item.label" :class="{gain:item.base>after,loss:item.base<after}">
     {{item.label}}
     <strong>{{mileageChange(item.base,after)}} <small v-if="item.base">{{(Math.abs(item.base-after)*100/item.base).toFixed(1)}}%</small></strong>
    </div>
   </div>
  </template>
  <p v-else-if="!day&&excluded.size">暂无同时具备 GPS 和道路里程的作业日。</p>
 </section>
</template>
<script setup>
import {computed} from 'vue'
import {gpsCaption,mileageChange} from '../workGpsMileage.js'
import WorkStartRepair from './WorkStartRepair.vue'
const props=defineProps({excluded:Map,day:String,data:Object,reviews:{type:Array,default:()=>[]},params:Object,api:Function,busy:Boolean})
defineEmits(['select','repair'])
const count=computed(()=>props.data.gpsDays)
const before=computed(()=>props.data.before??props.data.actual)
const after=computed(()=>props.data.after??props.data.optimized)
const comparisons=computed(()=>[
 {label:'调序收益 · 对比司机顺序',base:before.value},
 {label:'预计收益 · 对比司机 GPS',base:props.data.gps}
])
const km=m=>(m/1000).toFixed(3)+' km'
</script>
<style scoped>
.mileage{margin:10px 0;font-variant-numeric:tabular-nums}
details,.caption{color:#506681;margin:8px 0;font-size:13px}
summary{cursor:pointer;width:fit-content}
summary span{margin-left:12px}
.excluded{display:flex;flex-wrap:wrap;align-items:center;gap:12px;padding:5px 0}
.excluded button{cursor:pointer;border:1px solid #c5d7eb;background:white;color:#145ab0;border-radius:6px;padding:5px 9px}
.excluded .selected{background:#185ebc;color:white}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(215px,1fr));gap:10px}
.grid>div{background:#f2f6fb;border-radius:9px;padding:14px;font-size:13px}
.grid strong{display:block;font-size:clamp(17px,1.25vw,23px);margin-top:6px}
.grid small{font-size:14px}
.grid .gain{background:#e8f8f3;color:#07685a}
.grid .loss{background:#fff1ee;color:#a53927}
</style>
