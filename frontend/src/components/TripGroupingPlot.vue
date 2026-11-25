<template>
  <section class="grouping-plot">
    <h3>分组与装载预览</h3>
    <p class="muted">每趟一种颜色，灰色为待分配；黑色边框／圆心表示锁定，红色边框表示本次调整转移的点。点击点查看详情，点击图例聚焦某趟。此图不绘制路线连线。</p>
    <div class="grouping-grid">
      <div>
        <RouteMapPanel :original-points="[]" :optimized-points="mapPoints" :route-layers="mapLayers"
          :show-original="false" :show-playback="false" :show-optimized-toggle="false" :points-only="true"
          :focus-legend-on-click="true" @select-point="selectPoint" />
        <p v-if="missingCount" class="warning">{{ missingCount }} 个点缺少有效坐标，未显示在地图中；仍保留原分组。</p>
        <div v-if="selected" class="selected-detail" role="status">
          <strong>{{ selected.facilityName || selected.facilityId }}</strong>
          <p>{{ pointRestrictionLabel(selected) }} · {{ formatWeight(selected.estimatedWeightKg) }}</p>
          <p>{{ selectedMembership }}<template v-if="moved.has(selectedIndex)"> · 本次调整发生转移</template></p>
        </div>
      </div>
      <div class="load-chart" aria-label="各趟实际重量与目标重量对比">
        <h4>各趟装载</h4>
        <p class="muted">实心条：当前重量；竖线：目标重量。额定载重 {{ formatWeight(capacityKg) }}。</p>
        <div v-for="(row, index) in rows" :key="trips[index].id" class="load-row">
          <strong>第{{ index + 1 }}趟 · {{ trips[index].indices.length }}点</strong>
          <div class="load-track" :aria-label="`第${index + 1}趟，当前 ${row.weight} kg，目标 ${row.target ?? '未设置'} kg`" role="img">
            <div class="load-fill" :style="{ width: percent(row.weight), background: colors[index % colors.length] }"></div>
            <span v-if="row.target != null" class="load-target" :style="{ left: percent(row.target) }"></span>
          </div>
          <small>{{ formatWeight(row.weight) }} / 目标 {{ formatWeight(row.target) }}<template v-if="Number(capacityKg) > 0"> · {{ (row.weight / capacityKg * 100).toFixed(1) }}%</template></small>
          <small v-if="row.unknown" class="warning">{{ row.unknown }} 个点重量未知，当前重量仅统计已知值</small>
          <small v-if="row.weight > Number(capacityKg) && Number(capacityKg) > 0" class="warning">超过额定载重</small>
        </div>
        <p>待分配 {{ pendingCount }} 点</p>
        <p class="muted">图表随分组实时更新；改变模式只更新目标参考线，点击“按装载目标调整”才会移动点位。</p>
      </div>
    </div>
  </section>
</template>

<script setup>
import { computed, ref } from 'vue'
import RouteMapPanel from './RouteMapPanel.vue'
import { pointRestrictionLabel } from '../assignedTripPlanning.js'
const props = defineProps({ trips: Array, points: Array, capacityKg: Number, mode: String, targetRate: Number, moves: Array })
const colors = ['#1976d2', '#f97316', '#109b62', '#a855f7', '#a26908', '#0891b2', '#be185d']
const valid = p => p.longitude != null && p.longitude !== '' && p.latitude != null && p.latitude !== ''
  && Number.isFinite(Number(p.longitude)) && Number.isFinite(Number(p.latitude)) && Math.abs(Number(p.longitude)) <= 180 && Math.abs(Number(p.latitude)) <= 90
const moved = computed(() => new Set((props.moves || []).flatMap(move => [...move.outgoing, ...move.incoming])))
const assigned = computed(() => new Set(props.trips.flatMap(trip => trip.indices)))
const pendingCount = computed(() => props.points.length - assigned.value.size)
const missingCount = computed(() => props.points.filter(p => !valid(p)).length)
const mapLayers = computed(() => [...props.trips.map((trip, tripIndex) => ({ key: trip.id, label: `第${tripIndex + 1}趟 · ${trip.indices.length}点`, color: colors[tripIndex % colors.length],
  points: trip.indices.filter(i => valid(props.points[i])).map(i => ({ ...props.points[i], groupingIndex: i,
    groupingLocked: trip.lockedIndices.includes(i), groupingMoved: moved.value.has(i), routeColor: colors[tripIndex % colors.length], overviewOrder: `${tripIndex + 1}-${trip.indices.indexOf(i) + 1}` })) })),
  { key: 'pending', label: `待分配 · ${pendingCount.value}点`, color: '#94a3b8', points: props.points.flatMap((p, i) => !assigned.value.has(i) && valid(p) ? [{ ...p, groupingIndex: i, routeColor: '#94a3b8', overviewOrder: `待${i + 1}` }] : []) }])
const mapPoints = computed(() => mapLayers.value.flatMap(layer => layer.points))
const selectedIndex = ref(null)
const selected = computed(() => selectedIndex.value == null ? null : props.points[selectedIndex.value])
const selectedMembership = computed(() => props.trips.flatMap((trip, i) => trip.indices.includes(selectedIndex.value) ? [`第${i + 1}趟${trip.lockedIndices.includes(selectedIndex.value) ? '（已锁定）' : ''}`] : []).join('、') || '待分配')
function selectPoint(point) { selectedIndex.value = point.groupingIndex }
const rows = computed(() => {
  const weights = props.trips.map(trip => trip.indices.reduce((sum, i) => sum + (Number.isFinite(Number(props.points[i].estimatedWeightKg)) ? Math.max(0, Number(props.points[i].estimatedWeightKg)) : 0), 0))
  const total = weights.reduce((sum, w) => sum + w, 0)
  const ceiling = Number(props.capacityKg) * Number(props.targetRate) / 100
  let remaining = total
  return props.trips.map((trip, i) => {
    let target = null
    if (props.mode === 'CUSTOM') target = trip.targetLoadKg === '' || trip.targetLoadKg == null ? null : Number(trip.targetLoadKg)
    else if (ceiling > 0 && Number(props.targetRate) <= 100) {
      target = props.mode === 'AVERAGE' ? Math.min(ceiling, total / props.trips.length) : Math.min(ceiling, remaining)
      remaining -= target
    }
    return { weight: weights[i], target: Number.isFinite(target) ? target : null,
      unknown: trip.indices.filter(i => props.points[i].estimatedWeightKg == null || props.points[i].estimatedWeightKg === '' || !Number.isFinite(Number(props.points[i].estimatedWeightKg)) || Number(props.points[i].estimatedWeightKg) < 0).length }
  })
})
const scale = computed(() => Math.max(1, Number(props.capacityKg) || 0, ...rows.value.flatMap(row => [row.weight, row.target || 0])) * 1.05)
const percent = value => `${Math.max(0, Number(value) || 0) / scale.value * 100}%`
const formatWeight = weight => weight == null ? '未设置／未知' : `${Number(weight).toFixed(1)} kg`
</script>

<style scoped>
.grouping-plot { margin: 16px 0; padding: 12px; border: 1px solid #dce7f1; border-radius: 8px; }
.grouping-grid { display: grid; grid-template-columns: minmax(0, 2fr) minmax(260px, 1fr); gap: 16px; }
.grouping-grid > div { min-width: 0; }
.load-track { position: relative; height: 22px; background: #edf2f7; border-radius: 4px; margin: 8px 0; }
.load-fill { height: 100%; border-radius: 4px; }
.load-target { position: absolute; top: -4px; height: 30px; border-left: 3px solid #111827; }
.load-row { margin: 18px 0; }
.load-row small { display: block; }
.selected-detail { padding: 10px; background: #f1f6fb; border-radius: 6px; margin-top: 8px; }
@media (max-width: 1000px) { .grouping-grid { grid-template-columns: 1fr; } }
</style>
