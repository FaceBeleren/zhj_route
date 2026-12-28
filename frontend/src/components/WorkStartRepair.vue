<template>
 <div class="repair" v-if="item">
  <template v-if="item.patch">
   <span>{{item.day}} · 已核实出车段 · {{description(item.patch)}}</span>
   <button :disabled="busy" @click="save(null)">撤销补算</button>
  </template>
  <template v-else-if="preview">
   <span>{{description(preview)}} · 补后全天 {{km(preview.gps)}}</span>
   <button class="confirm" :disabled="busy" @click="save(preview)">已核实从车队出发，补算并纳入</button>
   <button @click="preview=null">取消</button>
  </template>
  <button v-else :disabled="busy||loading" @click="check">{{loading?'正在核对轨迹…':'核实出车段'}}</button>
  <span v-if="error" role="alert">{{error}}</span>
 </div>
</template>
<script setup>
import {ref,onBeforeUnmount,watch} from 'vue'
import {circuitGps} from '../workCircuit.js'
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
watch(()=>[props.item?.key,props.item?.id,props.params,props.busy],reset,{flush:'sync'})
const km=m=>(m/1000).toFixed(3)+' km'
function description(value){
 const {first,distance}=value.startRepair
 const time=new Date(first.time).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})
 return '车队 → '+time+' 首条 GPS（'+first.longitude.toFixed(6)+', '+first.latitude.toFixed(6)+'）· 百度补算 '+km(distance)
}
async function check(){
 reset()
 loading.value=true
 const request=pending=new AbortController()
 const {signal}=request,{unitId,routeId}=props.params
 const {car,circuit,end}=props.item
 const load=day=>props.api('/api/flow-analysis/vehicle-gps-track?'+new URLSearchParams({day,unitId,routeId,carCode:car}),{signal})
 try{
  const patch=await circuitGps(circuit,load,props.api,signal,undefined,true)
  signal.throwIfAborted()
  if(patch.gpsEnd!==end)throw Error('回场定位已变化，请重新计算后核实')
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
