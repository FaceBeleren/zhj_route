<template>
 <section>
  <p v-if="loading" role="status">读取当日百度道路折线 {{progress}}　<button @click="stop">停止</button></p>
  <p v-else-if="error" role="alert">{{error}}　<button @click="load">重试</button></p>
  <template v-else-if="lines.length">
   <p>百度推荐道路 · 点击趟次图例聚焦，可沿道路回放。{{selectedName}}</p>
   <RouteMapPanel :original-points="[]" :optimized-points="points" :route-layers="layers"
    :playback-choices="playback" :focus-legend-on-click="true" :show-original="false"
    :optimized-label="label" selectable-markers @select-point="p=>emit('select',String(p.facilityId))"/>
  </template>
 </section>
</template>
<script setup>
import {computed,ref,shallowRef,onMounted,onBeforeUnmount} from 'vue'
import RouteMapPanel from './RouteMapPanel.vue'
import {dayRoads} from '../workRoadCosts.js'
const props=defineProps({markers:Array,stops:Array,api:Function,label:String,selected:String})
const emit=defineEmits(['select'])
const lines=shallowRef([]),loading=ref(false),progress=ref(''),error=ref('')
const colors=['#1976d2','#f97316','#109b62','#a855f7','#a26908']
const color=n=>colors[(n-1)%colors.length]
const selectedName=computed(()=>props.markers.find(p=>p.id===props.selected)?.name)
const points=computed(()=>props.markers.map((p,i)=>({
 facilityId:p.id,facilityName:p.name,longitude:p.longitude,latitude:p.latitude,
 overviewOrder:p.id,routeColor:color(props.stops[Math.max(0,i-1)].trip),
 comparisonSelected:p.id===props.selected
})))
const layers=computed(()=>{
 const groups=new Map()
 props.stops.forEach((stop,i)=>{
  const n=stop.trip
  if(!groups.has(n))groups.set(n,{key:n,label:'第'+n+'趟',color:color(n),points:[points.value[i]],segments:[]})
  groups.get(n).points.push(points.value[i+1])
 })
 for(const line of lines.value)groups.get(line.trip).segments.push({path:line.path,pathSource:'OD_CACHE',distance:line.meters})
 return [...groups.values()]
})
const playback=computed(()=>[{key:'optimized',label:props.label,paths:lines.value.map(l=>l.path)}])
let request
function stop(){
 request?.abort()
 loading.value=false
 error.value='已停止加载道路。'
}
async function load(){
 request?.abort()
 const {signal}=request=new AbortController()
 loading.value=true;progress.value='';error.value='';lines.value=[]
 try{
  const data=await dayRoads(props.markers,props.stops,props.api,signal,(n,total)=>{if(!signal.aborted)progress.value=n+' / '+total})
  if(signal.aborted)return
  if(data.missing.length)error.value='缺少 '+data.missing.length+' 段道路，未拼接不完整的路线。'+data.missing.slice(0,2).join('、')
  else if(!data.lines.length)error.value='当日没有不同坐标之间的行驶路段。'
  else lines.value=data.lines
 }catch(e){if(!signal.aborted)error.value=e.message}
 finally{if(!signal.aborted)loading.value=false}
}
onMounted(load)
onBeforeUnmount(()=>request?.abort())
</script>
