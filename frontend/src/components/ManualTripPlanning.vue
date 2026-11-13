<template>
  <section class="panel manual-trip-planning">
    <div class="panel-head">
      <div>
        <h2>手动调整并分趟</h2>
        <span class="muted">{{ context.label }} · {{ pointCount }} 个收运点</span>
      </div>
      <button type="button" class="secondary" @click="$emit('close')">返回岗位分配</button>
    </div>

    <p>拖动点位可调整趟内顺序或移到其他趟。用「在此分趟」将本趟剩余点移到新的一趟。</p>
    <p class="muted">起点 {{ pointName(context.start) }} · 处理厂 {{ pointName(context.terminal) }} · {{ context.returnLeg ? '含最终返场' : '最终返场已关闭' }}。试算结果独立于来源方案。</p>
    <div class="trip-actions">
      <button type="button" class="secondary" :disabled="busy" @click="reset">恢复原分趟</button>
      <button type="button" :disabled="busy" @click="calculate">{{ busy ? progress : '计算对比' }}</button>
    </div>
    <p v-if="error" role="alert" class="warning">{{ error }}</p>

    <div class="trip-editor">
      <section v-for="(trip, tripIndex) in trips" :key="tripIndex" class="trip-group"
        @dragover.prevent @drop.prevent="drop(tripIndex, trip.length)">
        <div class="trip-group-head">
          <strong>第{{ tripIndex + 1 }}趟 · {{ trip.length }}点 · {{ weight(trip).toFixed(1) }} kg</strong>
          <span v-if="weight(trip) > context.capacityKg + 1e-6" class="warning">超过额定载重 {{ context.capacityKg }} kg</span>
          <span v-else-if="weight(trip) > context.targetKg + 1e-6" class="muted">超过目标装载量 {{ context.targetKg.toFixed(1) }} kg</span>
          <button v-if="tripIndex < trips.length - 1" type="button" class="secondary" :disabled="busy" @click="merge(tripIndex)">合并下一趟</button>
        </div>
        <ol>
          <li v-for="(point, pointIndex) in trip" :key="point.facilityId"
            :draggable="!busy" @dragstart="startDrag($event, tripIndex, pointIndex)" @dragend="dragged = null"
            @dragover.prevent @drop.stop.prevent="drop(tripIndex, pointIndex)">
            <span>{{ pointIndex + 1 }}. {{ pointName(point) }}</span>
            <div class="trip-actions">
              <button type="button" class="secondary" :disabled="busy || pointIndex === 0" @click="move(tripIndex, pointIndex, tripIndex, pointIndex - 1)">前移</button>
              <button type="button" class="secondary" :disabled="busy || pointIndex === trip.length - 1" @click="move(tripIndex, pointIndex, tripIndex, pointIndex + 2)">后移</button>
              <select v-if="trips.length > 1" :aria-label="'移动 ' + pointName(point) + ' 到其他趟'" :disabled="busy" @change="moveToTrip($event, tripIndex, pointIndex)">
                <option value="" disabled selected>移到其他趟</option>
                <option v-for="(_, index) in trips" v-show="index !== tripIndex" :key="index" :value="index" :disabled="index === tripIndex">第{{ index + 1 }}趟末尾</option>
              </select>
              <button v-if="pointIndex < trip.length - 1" type="button" class="secondary" :disabled="busy" @click="split(tripIndex, pointIndex)">在此分趟</button>
            </div>
          </li>
        </ol>
      </section>
    </div>

    <h3>规划道路里程对比</h3>
    <p v-if="candidate">手动方案较原方案 {{ delta >= 0 ? '+' : '−' }}{{ formatKm(Math.abs(delta)) }}</p>
    <div class="trial-comparison">
      <section v-for="result in results" :key="result.key">
        <h4>{{ result.title }}</h4>
        <div class="flow-actual-distance-grid trial-mileage">
          <PlannedMileageCard :mileage="result.mileage" :note="mileageNote" />
        </div>
        <ul class="trial-leg-list">
          <li v-for="leg in result.legs" :key="leg.no">
            <template v-if="leg.returnOnly">最终返场 · {{ formatKm(leg.distance) }}</template>
            <template v-else>第{{ leg.no }}趟 · {{ leg.pointCount }}点 · {{ formatKm(leg.distance) }} · {{ leg.startTime }}—{{ leg.endTime }}
              <span v-if="leg.violationCount" class="warning"> · 时间窗冲突 {{ leg.violationCount }}处（{{ leg.points.filter(point => point.timeWindowViolation).map(pointName).join('、') }}）</span>
            </template>
          </li>
        </ul>
        <RouteMapPanel :original-points="[]" :optimized-points="result.legs.flatMap(leg => leg.points)"
          :route-layers="result.layers" :playback-choices="result.playbackChoices" :focus-legend-on-click="true"
          :show-original="false" :optimized-label="result.title" />
      </section>
      <p v-if="!candidate" class="muted">点击「计算对比」查看手动分趟的全程里程和地图。</p>
    </div>
  </section>
</template>

<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import PlannedMileageCard from './PlannedMileageCard.vue'
import RouteMapPanel from './RouteMapPanel.vue'
import { summarizeSingleTripMileage } from '../singleTripDetours.js'
import { calculateManualTrips } from '../manualTripPlanning.js'

const props = defineProps({ context: { type: Object, required: true } })
defineEmits(['close'])

const trips = ref([])
const candidate = ref(null)
const busy = ref(false)
const progress = ref('')
const error = ref('')
let dragged = null
let controller = null

const pointCount = computed(() => trips.value.reduce((sum, trip) => sum + trip.length, 0))
const mileageNote = computed(() => props.context.returnLeg ? '含最终返场。' : '最终返场已关闭。')
const colors = ['#1976d2', '#f97316', '#10b981', '#d946ef', '#b5850b']

function describe(key, title, legs) {
  return {
    key, title, legs, mileage: summarizeSingleTripMileage(legs),
    layers: legs.map((leg, index) => ({ key: leg.no, label: leg.returnOnly ? '最终返场' : `第${leg.no}趟`,
      color: leg.returnOnly ? '#8b5cf6' : colors[index % colors.length], points: leg.points, segments: leg.segments })),
    playbackChoices: [{ key: 'optimized', label: '全部行程', paths: legs.flatMap(leg => leg.segments.map(segment => segment.path).filter(path => path?.length >= 2)) }]
  }
}

const baseline = computed(() => describe('original', '原方案', props.context.legs))
const results = computed(() => candidate.value ? [baseline.value, candidate.value] : [baseline.value])
const delta = computed(() => (candidate.value?.mileage.totalMeters ?? 0) - baseline.value.mileage.totalMeters)

function pointName(point) {
  return point.facilityName || point.facilityId
}

function weight(points) {
  return points.reduce((sum, point) => sum + Number(point.estimatedWeightKg || 0), 0)
}

function formatKm(meters) {
  return (meters / 1000).toFixed(2) + ' km'
}

function clearResult() {
  candidate.value = null
  error.value = ''
}

function reset() {
  trips.value = props.context.legs.filter(leg => !leg.returnOnly)
    .map(leg => leg.points.filter(point => point.role === 'MIDDLE' && !point.scheduleSkipped))
    .filter(trip => trip.length)
  clearResult()
}
reset()

function move(fromTrip, fromIndex, toTrip, toIndex) {
  if (fromTrip === toTrip && (toIndex === fromIndex || toIndex === fromIndex + 1)) return
  const [point] = trips.value[fromTrip].splice(fromIndex, 1)
  const insertAt = fromTrip === toTrip && toIndex > fromIndex ? toIndex - 1 : toIndex
  trips.value[toTrip].splice(insertAt, 0, point)
  if (!trips.value[fromTrip].length) trips.value.splice(fromTrip, 1)
  clearResult()
}

function moveToTrip(event, trip, point) {
  if (event.target.value === '') return
  const target = Number(event.target.value)
  event.target.value = ''
  move(trip, point, target, trips.value[target].length)
}

function startDrag(event, trip, point) {
  dragged = { trip, point }
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('text/plain', pointName(trips.value[trip][point]))
}

function drop(trip, index) {
  if (!busy.value && dragged) move(dragged.trip, dragged.point, trip, index)
  dragged = null
}

function split(trip, index) {
  trips.value.splice(trip + 1, 0, trips.value[trip].splice(index + 1))
  clearResult()
}

function merge(trip) {
  const [next] = trips.value.splice(trip + 1, 1)
  trips.value[trip].push(...next)
  clearResult()
}

async function calculate() {
  if (busy.value) return
  clearResult()
  busy.value = true
  const request = new AbortController()
  controller = request
  try {
    const legs = await calculateManualTrips(trips.value, {
      ...props.context,
      resolveRoad: points => props.context.resolveRoad(points, request.signal),
      onProgress: no => { progress.value = `正在计算第${no}／${trips.value.length}趟…` }
    })
    if (!request.signal.aborted) candidate.value = describe('manual', '手动方案', legs)
  } catch (err) {
    if (!request.signal.aborted) error.value = err.message || String(err)
  } finally {
    busy.value = false
    controller = null
  }
}

onBeforeUnmount(() => controller?.abort())
</script>

<style scoped>
.manual-trip-planning { padding: 16px; }
.trip-actions, .trip-group-head { display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.trip-editor { display: grid; gap: 8px; margin: 12px 0; max-height: 420px; overflow: auto; }
.trip-group { border: 1px solid #dce7f1; border-radius: 7px; padding: 8px; }
.trip-group ol, .trial-leg-list { margin: 6px 0; padding: 0; list-style: none; }
.trip-group li { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px; padding: 4px 0; border-top: 1px solid #edf2f7; }
.trip-group li[draggable=true] { cursor: grab; }
.trial-comparison { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
.trial-mileage { grid-template-columns: 1fr; }
@media (max-width: 800px) { .trial-comparison { grid-template-columns: 1fr; } }
</style>
