<template>
  <div class="planning-settings">
    <label class="planning-choice">
      <span>规划策略</span>
      <select :value="strategy" @change="$emit('update:strategy', $event.target.value)">
        <option value="DIRECT_GROUP">直线快速分组</option>
        <option value="DIRECT_GROUP_ROAD_REFINE">直线分组 + 道路精排</option>
        <option value="ROAD_GLOBAL">全程实际距离</option>
      </select>
      <small>{{ descriptions[strategy] }}</small>
    </label>
    <label class="planning-choice">
      <span>插入评价方式</span>
      <select :value="evaluation || 'DISTANCE'" @change="$emit('update:evaluation', $event.target.value)">
        <option value="DISTANCE">距离增量优先</option>
        <option value="PER_KG">单位垃圾量增程优先</option>
      </select>
      <small>{{ evaluation === 'PER_KG' ? '比较新增米数 ÷ 预计公斤数，越小越优先。' : '比较新增距离，越小越优先。' }}</small>
      <template v-if="evaluation === 'PER_KG'">
        <span>缺失重量补值 kg</span>
        <input type="number" min="0.01" step="any" :value="missingWeightKg" placeholder="留空取有效点重量中位数"
          @input="$emit('update:missingWeightKg', $event.target.value === '' ? null : Number($event.target.value))" />
        <small>零重量或缺失重量先按桶信息估重，再用补值参与评分和载重分趟；全部缺失且未填补值时按距离增量排序。</small>
      </template>
    </label>
  </div>
</template>

<script setup>
defineProps({ strategy: String, evaluation: String, missingWeightKg: Number })
defineEmits(['update:strategy', 'update:evaluation', 'update:missingWeightKg'])

const descriptions = {
  DIRECT_GROUP: '按直线距离选择点位、分趟和排序。',
  DIRECT_GROUP_ROAD_REFINE: '先按直线距离分趟，再按道路距离调整趟内顺序。',
  ROAD_GLOBAL: '选择点位、分趟和排序均采用道路距离。'
}
</script>

<style scoped>
.planning-settings {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(220px, 0.65fr);
  gap: 20px;
  align-items: start;
  padding: 14px 16px;
  margin-block: 4px;
  border: 1px solid #dce6f0;
  border-radius: 10px;
  background: #f7faff;
}
.planning-settings .planning-choice {
  display: grid;
  gap: 7px;
  color: #324d69;
}
.planning-choice > span { font-size: 13px; font-weight: 600; }
.planning-settings .planning-choice select {
  width: 100%;
  max-width: 420px;
  height: 36px;
  border-color: #bdcfe2;
  color: #233d59;
}
.planning-settings small { display: block; color: #6d7f92; font-size: 12px; line-height: 1.6; }
.planning-debug { padding: 7px 0; }
.planning-debug summary {
  display: flex;
  align-items: center;
  gap: 10px;
  cursor: pointer;
  color: #526a82;
  font-size: 12px;
  list-style: none;
}
.planning-debug summary::-webkit-details-marker { display: none; }
.planning-debug summary::before { content: '›'; font-size: 18px; line-height: 1; }
.planning-debug[open] summary::before { transform: rotate(90deg); }
.planning-debug summary span { color: #7b8b9c; }
.planning-settings .planning-trace { display: flex; align-items: center; gap: 8px; margin: 12px 0 6px; }
.planning-settings .planning-trace input { width: 15px; height: 15px; padding: 0; margin: 0; accent-color: #1766c7; }
@media (max-width: 700px) {
  .planning-settings { grid-template-columns: 1fr; gap: 8px; }
  .planning-settings .planning-choice select { max-width: none; }
}
</style>
