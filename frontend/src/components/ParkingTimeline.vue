<template>
 <section class="parking-timeline" :aria-label="rowMode==='hotspot'?'当天各位置停车时间图':'每日停车起止时间图'">
  <header><div><h4>{{rowMode==='hotspot'?'当天各位置停车起止时间':'每日停车起止时间'}}</h4><p>横条左端到达、右端离开；点击横条高亮地图，点击{{rowMode==='hotspot'?'热点名称查看多天记录':'日期查看当天所有停车'}}</p></div><label><input v-model="fullRange" type="checkbox" />完整24小时</label></header>
  <div class="timeline-legend"><span v-for="car in cars" :key="car"><i :style="{background:color(car)}"></i>{{car}}</span><span>浅色：原始停车范围　深色：本次计入范围</span></div>
  <p v-if="layout.overnight" class="timeline-note">按班次开始日排列，凌晨停车归到前一天班次；横轴连续显示至次日。</p>
  <p v-if="layout.legacy" class="timeline-note">部分旧结果未保留原始起止时间，仅显示统计范围；重新分析可获取原始时间。</p>
  <div v-if="layout.rows.length" class="timeline-scroll">
   <div class="timeline-content">
    <div class="timeline-axis"><span class="timeline-date">{{rowMode==='hotspot'?'停车位置':layout.overnight?'班次开始日':'出现日期'}}</span><div class="timeline-hours"><span v-for="tick in layout.ticks" :key="tick.value" :style="{left:position(tick.value)+'%'}">{{tick.label}}</span></div></div>
    <div v-for="row in layout.rows" :key="row.key" class="timeline-row" :style="{height:row.height+'px'}">
     <span class="timeline-date"><button type="button" class="timeline-row-link" :disabled="rowMode==='hotspot'&&!row.hotspotId" :aria-label="rowMode==='hotspot'?'查看热点 '+row.label+' 的多天停车':'查看 '+row.day+' 当天所有停车'" @click="$emit(rowMode==='hotspot'?'select-hotspot':'select-date',rowMode==='hotspot'?row.hotspotId:row.day)">{{row.label}}<span v-if="rowMode==='date'||row.hotspotId"> ↗</span></button></span>
     <div class="timeline-track">
      <i v-for="tick in layout.ticks" :key="tick.value" class="timeline-grid" :style="{left:position(tick.value)+'%'}"></i>
      <button v-for="bar in row.bars" :key="bar.key" type="button" class="timeline-bar" :class="{selected:bar.segments.some(s=>s.index===selectedIndex)}" :style="barStyle(bar)" :aria-label="description(bar)" @mouseenter="showTooltip($event,bar)" @mousemove="showTooltip($event,bar)" @mouseleave="tooltip=null" @focus="showTooltip($event,bar)" @blur="tooltip=null" @click="$emit('select-event',bar.index)">
       <span v-for="segment in (bar.excludedReason?[]:bar.segments)" :key="segment.index" class="timeline-effective" :style="{left:100*(segment.start-bar.start)/(bar.end-bar.start)+'%',width:100*(segment.end-segment.start)/(bar.end-bar.start)+'%',background:color(bar.carCode)}" @click.stop="$emit('select-event',segment.index)"></span>
      </button>
     </div>
    </div>
   </div>
  </div>
  <p v-else class="timeline-note">没有可展示的有效停车时间。</p>
  <small>时间均为北京时间；{{rowMode==='hotspot'?'未达门槛记录仍保留在当天视角。':'日期不出现表示该热点没有计入的停车事件。'}}短横条至少显示3像素，准确时长见悬浮说明。</small>
  <Teleport to="body"><div v-if="tooltip" class="parking-time-tooltip" role="tooltip" :style="{left:tooltip.x+'px',top:tooltip.y+'px'}"><strong>{{tooltip.bar.day}} · {{tooltip.bar.carCode}}</strong><div>{{tooltip.bar.hasOriginal?'原始停车':'记录时间'}}：{{stamp(tooltip.bar.originalStart)}} — {{stamp(tooltip.bar.originalEnd)}}</div><div>原始时长：{{((tooltip.bar.originalEnd-tooltip.bar.originalStart)/60000).toFixed(1)}}分钟</div><div v-if="tooltip.bar.excludedReason">未计入 · {{tooltip.bar.excludedReason}}</div><div v-else>本次计入：{{tooltip.bar.segments.reduce((sum,s)=>sum+s.end-s.start,0).toFixed(1)}}分钟</div><div v-if="!tooltip.bar.excludedReason && clipped(tooltip.bar)">部分时间被岗位时段或每日时间截取</div></div></Teleport>
 </section>
</template>
<script setup>
import { computed, ref, watch } from 'vue'
import { buildParkingTimeline } from '../parkingTimeline.js'
const props=defineProps({events:{type:Array,default:()=>[]},parameters:{type:Object,default:()=>({})},selectedIndex:{type:Number,default:-1},rowMode:{type:String,default:'date'},selectedDate:{type:String,default:''}})
defineEmits(['select-event','select-date','select-hotspot'])
const fullRange=ref(false),tooltip=ref(null)
const layout=computed(()=>buildParkingTimeline(props.events,props.parameters,fullRange.value,{rowMode:props.rowMode,selectedDate:props.selectedDate}))
const cars=computed(()=>[...new Set(props.events.map(e=>e.carCode))].sort())
const palette=['#2563eb','#0f766e','#9333ea','#c2410c','#be185d','#0369a1']
function color(car){const i=Math.max(0,cars.value.indexOf(car));return i<palette.length?palette[i]:'hsl('+((i*137.5)%360)+',65%,40%)'}
function position(value){return 100*(value-layout.value.axisStart)/(layout.value.axisEnd-layout.value.axisStart)}
function barStyle(bar){return {left:position(bar.start)+'%',width:position(bar.end)-position(bar.start)+'%',top:bar.lane*25+10+'px',background:bar.excludedReason?'#f1f5f9':color(bar.carCode)+'33',borderColor:bar.excludedReason?'#94a3b8':color(bar.carCode)}}
const formatter=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false})
const stamp=value=>formatter.format(new Date(value))
function description(bar){return bar.day+' '+bar.carCode+' '+stamp(bar.originalStart)+'至'+stamp(bar.originalEnd)+'，点击查看明细'}
function clipped(bar){return bar.segments.length!==1 || bar.segments[0].start!==bar.start || bar.segments[0].end!==bar.end}
function showTooltip(event,bar){const r=event.currentTarget.getBoundingClientRect();const x=event.clientX || r.left,y=event.clientY || r.bottom;tooltip.value={bar,x:Math.max(8,Math.min(x+12,window.innerWidth-350)),y:Math.max(8,Math.min(y+12,window.innerHeight-160))}}
watch(()=>props.events,()=>{tooltip.value=null})
</script>
<style scoped>
.parking-timeline{margin-top:20px;padding:16px;border:1px solid #dbe5f0;border-radius:8px;background:#fcfdff;min-width:0}.parking-timeline header{display:flex;justify-content:space-between;gap:14px;align-items:center}.parking-timeline h4{font-size:15px;margin:0 0 6px}.parking-timeline p{margin:0;color:#64748b;font-size:12px}.parking-timeline header label{display:flex;align-items:center;gap:5px;white-space:nowrap;font-size:12px}.parking-timeline input{width:auto;height:auto}.timeline-legend{display:flex;flex-wrap:wrap;gap:8px 20px;font-size:12px;color:#64748b;margin:12px 0}.timeline-legend span{display:flex;gap:6px;align-items:center}.timeline-legend i{width:12px;height:12px;border-radius:3px}.timeline-scroll{max-height:420px;overflow:auto;border:1px solid #e2e8f0;border-radius:6px;margin-top:10px}.timeline-content{min-width:780px;padding-right:30px;background:white}.timeline-axis{display:flex;position:sticky;top:0;z-index:2;background:#f1f5f9;height:38px;border-bottom:1px solid #dbe5f0}.timeline-date{flex:0 0 115px;padding:12px 10px;font-size:12px;color:#475569;background:#f8fafc}.parking-timeline button.timeline-row-link{padding:0;background:none;border:0;border-radius:0;color:#1565c0;text-align:left;font-size:12px;white-space:nowrap}.parking-timeline button.timeline-row-link:disabled{color:#64748b;opacity:1;cursor:default}.timeline-row-link:not(:disabled):hover{text-decoration:underline}.timeline-hours{position:relative;flex:1}.timeline-hours>span{position:absolute;top:12px;transform:translateX(-50%);font-size:11px;color:#64748b;white-space:nowrap}.timeline-hours>span:first-child{transform:none}.timeline-row{display:flex;border-bottom:1px solid #f1f5f9}.timeline-track{position:relative;flex:1}.timeline-grid{position:absolute;top:0;bottom:0;border-left:1px dashed #e2e8f0}.parking-timeline button.timeline-bar{position:absolute;height:17px;min-width:3px;padding:0;border-width:1px;border-style:solid;border-radius:4px;cursor:pointer;overflow:visible}.timeline-bar:hover,.timeline-bar:focus,.timeline-bar.selected{outline:2px solid #f59e0b;outline-offset:2px;z-index:1}.timeline-effective{position:absolute;top:0;bottom:0;min-width:1px;border-radius:2px}.parking-timeline .timeline-note{margin:8px 0;color:#64748b}.parking-timeline small{display:block;font-size:11px;line-height:1.6;color:#64748b;margin-top:10px}.parking-time-tooltip{position:fixed;z-index:10000;pointer-events:none;width:min(330px,calc(100vw - 16px));padding:12px 14px;background:#0f172a;color:white;border-radius:8px;box-shadow:0 6px 24px #0f172a33;font-size:12px;line-height:1.8;box-sizing:border-box}.parking-time-tooltip strong{display:block;margin-bottom:5px}@media(max-width:650px){.parking-timeline header{align-items:start;flex-direction:column}.parking-timeline{padding:10px}}
</style>
