<template>
 <div class="repair" v-if="item">
  <template v-if="item.patch">
   <span>{{item.day}} · {{item.late?'已确认处理厂往返':'已核实出车段'}} · {{description(item.patch)}}</span>
   <button :disabled="busy" @click="save(null)">{{item.late?'撤销纳入':'撤销补算'}}</button>
  </template>
  <template v-else-if="preview">
   <span>{{description(preview)}} · 合计 {{km(preview.gps)}}</span>
   <button class="confirm" :disabled="busy" @click="save(preview)">{{item.late?'确认属于当天作业，纳入对比':'已核实从车队出发，补算并纳入'}}</button>
   <button @click="preview=null">取消</button>
  </template>
  <template v-else-if="item.late">
   <span v-if="loading">正在核对轨迹…</span>
   <template v-else>
    <span v-if="!trips.length&&!error">回场当天未找到完整的处理厂往返</span>
    <button v-if="error&&!trips.length" @click="scan">重新识别</button>
    <button v-for="t in trips" :key="t.start" :disabled="busy" @click="check(t)">
     {{interval(t)}} · 核算里程
    </button>
   </template>
  </template>
  <button v-else :disabled="busy||loading" @click="check()">{{loading?'正在核对轨迹…':'核实出车段'}}</button>
  <span v-if="error" role="alert">{{error}}</span>
 </div>
</template>
<script setup>
import {ref,onBeforeUnmount,watch} from 'vue'
import {parkingDay} from '../parkingTimeline.js'
import {circuitGps,dumpReturns,previewReturn} from '../workCircuit.js'
const props=defineProps({item:Object,api:Function,params:Object,busy:Boolean})
const emit=defineEmits(['change'])
const preview=ref(null),error=ref(''),loading=ref(false)
let pending
function reset(){
 pending?.abort()
 pending=null
 preview.value=null
 error.value=''
 loading.value=false
}
onBeforeUnmount(reset)
const trips=ref([])
const clock=t=>new Date(t).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})
const interval=t=>clock(t.start)+' 出车 → '+clock(t.arrival)+'–'+clock(t.departure)+' 处理厂附近 → '+clock(t.end)+' 回场'
function load(day,signal){
 const {unitId,routeId}=props.params
 return props.api('/api/flow-analysis/vehicle-gps-track?'+new URLSearchParams({day,unitId,routeId,carCode:props.item.car}),{signal})
}
// 旧方案只存了首次回场信息，打开时自动补查当日候选，无需重跑优化。
async function scan(){
 reset()
 const item=props.item
 trips.value=item?.returns||[]
 if(!item?.late||item.patch||item.returns||props.busy)return
 const request=pending=new AbortController()
 loading.value=true
 try{
  const {points}=await load(parkingDay(item.end),request.signal)
  if(!request.signal.aborted)trips.value=dumpReturns(points,item.circuit,item.end)
 }catch(e){if(!request.signal.aborted)error.value=e.message}
 finally{if(pending===request)loading.value=false}
}
watch([()=>props.item?.key,()=>props.item?.id,()=>props.item?.returns,()=>props.params,()=>props.busy],scan,{immediate:true})
const km=m=>(m/1000).toFixed(3)+' km'
function description(value){
 if(value.returnTrip){
  const t=value.returnTrip
  return interval(t)+' · 首次回场前 '+km(t.main)+' + 往返 '+km(t.distance)+(value.gpsGaps?'（含道路补算 '+km(value.gpsAdded)+'）':'')
 }
 const {first,distance}=value.startRepair
 const time=new Date(first.time).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})
 return '车队 → '+time+' 首条 GPS（'+first.longitude.toFixed(6)+', '+first.latitude.toFixed(6)+'）· 百度补算 '+km(distance)
}
async function check(trip){
 reset()
 loading.value=true
 const request=pending=new AbortController()
 const {signal}=request
 const {circuit,end}=props.item
 const fetchDay=day=>load(day,signal)
 try{
  const patch=trip?await previewReturn(props.item,trip,fetchDay,props.api,signal):
   await circuitGps(circuit,fetchDay,props.api,signal,undefined,true)
  signal.throwIfAborted()
  if(!trip&&patch.gpsEnd!==end)throw Error('回场定位已变化，请重新计算后核实')
  preview.value=patch
 }catch(e){if(!signal.aborted)error.value=e.message}
 finally{if(pending===request)loading.value=false}
}
function save(patch){
 const {id,key}=props.item
 emit('change',{id,value:patch?{key,patch,confirmedAt:Date.now()}:null})
 reset()
}
</script>
<style scoped>
.repair{display:flex;align-items:center;flex-wrap:wrap;gap:8px;font-size:13px;color:#455e7c}
button{background:white;border:1px solid #bed0e3;border-radius:5px;color:#12569f;padding:5px 9px;cursor:pointer}
button.confirm{color:white;background:#185ebc}
button:disabled{opacity:.55}
[role=alert]{color:#9b3925}
</style>
