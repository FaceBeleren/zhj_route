<template>
 <div v-if="missing.size" class="gps-warning" role="status">
  <strong>黄色日期未计入 GPS 里程（{{missing.size}} 天），道路里程仍计入。</strong>
  <button v-for="[day,reason] in missing" :key="day" @click="$emit('select',day)">{{day.slice(5)}} · {{reason}}</button>
 </div>
</template>
<script setup>
defineProps({missing:{type:Map,required:true}})
defineEmits(['select'])
</script>
<style scoped>
.gps-warning{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:8px 12px;margin:10px 0;border-radius:6px;background:#fff8dc;color:#794407}
.gps-warning button{background:#ffedac;color:#663900;border:1px solid #e6b539}
</style>
