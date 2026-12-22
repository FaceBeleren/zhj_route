<template>
 <fieldset class="rules">
  <legend>作业约束</legend>
  <label>允许进入 <input aria-label="允许进入开始" type="time" step="1" v-model="r.allowTimeBegin" /> 至
   <input aria-label="允许进入结束" type="time" step="1" v-model="r.allowTimeEnd" /></label>
  <label>禁止进入 <input aria-label="禁止进入开始" type="time" step="1" :required="!!r.barredTimeEnd" v-model="r.barredTimeBegin" /> 至
   <input aria-label="禁止进入结束" type="time" step="1" :required="!!r.barredTimeBegin" v-model="r.barredTimeEnd" /></label>
  <label>最晚完成 <input aria-label="最晚完成" type="time" step="1" v-model="r.finish" /></label>
  <label>指定趟次
   <select v-model="r.tripMode" aria-label="指定趟次"><option v-for="(label,key) in tripLabels" :value="key" :key="key">{{label}}</option></select>
   <span v-if="r.tripMode!=='any'">第 <input aria-label="趟次编号" type="number" min="1" required v-model.number="r.trip"/> 趟</span>
  </label>
  <label>趟内顺序 <select v-model="r.order" aria-label="趟内顺序"><option v-for="(label,key) in orderLabels" :value="key" :key="key">{{label}}</option></select></label>
  <label>约束说明 <input aria-label="约束说明" v-model.trim="r.note" maxlength="200" placeholder="例如物业集中堆放，尽早收走" /></label>
  <small>留空表示不限，结束早于开始表示跨夜。按实际停车起止核对，优先趟次和尽量靠前、靠后仅作提示。</small>
 </fieldset>
</template>
<script setup>
import {orderLabels,tripLabels} from '../workRules.js'
defineProps({r:{type:Object,required:true}})
</script>
<style scoped>
.rules{display:grid;gap:8px;border:1px solid #dbe4ef;border-radius:8px;padding:12px;min-width:0}
.rules legend{color:#155db5;font-weight:bold}
.rules label{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.rules input{min-width:0}
.rules input[placeholder]{flex:1}
</style>
