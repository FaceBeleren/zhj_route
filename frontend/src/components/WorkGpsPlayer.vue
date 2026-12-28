<template>
 <div class="player" v-if="samples.length>1">
  <button type="button" class="primary" @click="playing?pause():play()">{{playing?'暂停':cursor>=last?'重播':'播放 GPS'}}</button>
  <button type="button" @click="reset">回到起点</button>
  <select aria-label="GPS 播放倍速" v-model.number="speed">
   <option v-for="v in [1,5,10,30,60,120,300,600,1200]" :key="v" :value="v">{{v}}×</option>
  </select>
  <input aria-label="GPS 播放进度" type="range" :min="first" :max="last" step="1000" :value="cursor"
   @pointerdown="pause" @input="seek(+$event.target.value)">
  <b>{{clock(cursor)}} / {{clock(last)}}</b>
  <label><input type="checkbox" v-model="follow">跟随小车</label>
  <span v-if="position?.gap">定位间隔超过 5 分钟，停在上一定位</span>
  <span v-else-if="visit">{{visit.order}} · {{visit.name}}</span>
 </div>
 <p v-else>有效带时间的 GPS 定位不足两个，无法播放。</p>
</template>
<script setup>
import {computed,ref,watch,onMounted,onBeforeUnmount} from 'vue'
import {locate,samplesOf} from '../workGpsPlayback.js'
const props=defineProps({track:Array,visits:Array})
const emit=defineEmits(['frame','visit'])
const samples=computed(()=>samplesOf(props.track))
const first=computed(()=>samples.value[0]?.time||0),last=computed(()=>samples.value.at(-1)?.time||0)
const cursor=ref(0),speed=ref(120),follow=ref(true),playing=ref(false)
const position=computed(()=>locate(samples.value,cursor.value))
const visit=computed(()=>props.visits.find(v=>v.start<=cursor.value&&cursor.value<=v.end))
const formatter=new Intl.DateTimeFormat('zh-CN',{hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false,timeZone:'Asia/Shanghai'})
const clock=ms=>formatter.format(ms)
let frame,previous
function pause(){playing.value=false;cancelAnimationFrame(frame)}
function tick(now){
 if(!playing.value)return
 cursor.value=Math.min(last.value,cursor.value+Math.min(200,now-previous)*speed.value)
 previous=now
 if(cursor.value>=last.value)pause()
 else frame=requestAnimationFrame(tick)
}
function play(){
 if(cursor.value>=last.value)cursor.value=first.value
 playing.value=true;previous=performance.now();frame=requestAnimationFrame(tick)
}
function seek(t){pause();cursor.value=Math.min(last.value,Math.max(first.value,t))}
function reset(){seek(first.value)}
watch(samples,reset,{immediate:true})
onMounted(()=>emit('frame',position.value,false))
watch([position,follow],()=>emit('frame',position.value,follow.value))
watch(visit,v=>emit('visit',v?.order||0),{immediate:true})
onBeforeUnmount(()=>{pause();emit('frame',null,false);emit('visit',0)})
defineExpose({seek})
</script>
<style scoped>
button,select{font:inherit;background:white;border:1px solid #c5d7eb;border-radius:6px;padding:7px 10px;color:#1455a5;cursor:pointer}
button.primary{background:#145fc4;border-color:#145fc4;color:white}
button:disabled{opacity:.5;cursor:default}
.player{display:flex;align-items:center;flex-wrap:wrap;gap:9px;background:#edf5ff;border-radius:8px;padding:10px;margin-bottom:10px}
.player input[type=range]{flex:1;min-width:180px;accent-color:#145fc4;cursor:pointer}
.player span{color:#0b6771}
</style>
