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
    <details class="planning-debug">
      <summary>调试设置<span>{{ traceEnabled ? '日志已开启' : '日志已关闭' }}</span></summary>
      <label class="planning-trace">
        <input type="checkbox" :checked="traceEnabled" @change="$emit('update:traceEnabled', $event.target.checked)" />
        记录插入过程
      </label>
      <small>将插入点、道路增程、载重及候选点写入数据库，供排查算法时查看。</small>
    </details>
  </div>
</template>

<script setup>
defineProps({ strategy: String, traceEnabled: Boolean })
defineEmits(['update:strategy', 'update:traceEnabled'])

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
