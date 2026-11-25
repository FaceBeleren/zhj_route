<template>
  <section class="panel assigned-trip-planning">
    <div class="panel-head">
      <div><h2>趟次分组</h2><span class="muted">{{ context.savedPlan?.groupName || context.originRouteName }}</span></div>
      <button type="button" class="secondary" @click="$emit('close')">{{ context.savedPlan ? '返回方案库' : '返回岗位分配' }}</button>
    </div>
    <p v-if="error" class="warning" role="alert">{{ error }}</p>
    <p v-if="status" role="status">{{ status }}</p>

    <template v-if="!routes.length">
      <p>先设置趟数与时间，按时间限制分组，再按地理位置分配剩余点，确认分组后生成路线。同一个点仍可手动安排到不同趟。</p>
      <div class="trip-actions">
        <label>趟数 <input v-model="tripCount" type="number" min="1" step="1" :disabled="busy" /></label>
        <button type="button" class="secondary" :disabled="busy" @click="setTripCount">设置趟数</button>
        <button type="button" class="secondary" :disabled="busy" @click="addTrip">增加一趟</button>
      </div>
      <p class="muted">逐趟填写起止时间后自动分配。保留手动勾选；无时间限制的点留待手动安排。多趟匹配时优先可收运时间最长的趟，平局优先点少的趟。结束早于开始表示跨午夜。此处仅按时间段归属，不保证道路行驶后准时收运。</p>
      <button type="button" class="secondary" :disabled="busy" @click="autoAssign">按时间自动分配</button>
      <button type="button" class="secondary" :disabled="busy" @click="autoAssignLocation">按位置分配剩余点</button>
      <p class="muted">位置分组以各趟现有收运点为基础，按经纬度距离聚类；保留已有分组，遵守点位时间限制。空趟自动选择分散的种子点；缺坐标或无法匹配的点保留待分配。分组不计算道路里程，也不限制载重。</p>
      <ul v-if="allocationPending.length" class="insertion-queue">
        <li v-for="item in allocationPending" :key="item.index">{{ pointName(context.points[item.index]) }}：{{ item.reason }}</li>
      </ul>
      <div class="route-display-toggle trip-tabs">
        <button v-for="(trip, index) in trips" :key="trip.id" type="button" :disabled="busy"
          :class="{ active: activeTrip === index }" @click="activeTrip = index">第{{ index + 1 }}趟 · {{ trip.timeBegin || '未设时间' }}—{{ trip.timeEnd || '未设时间' }} · {{ trip.indices.length }}点</button>
        <button type="button" :class="{ active: activeTrip === -1 }" :disabled="busy" @click="activeTrip = -1">待分配点 · {{ context.points.length - assignedIndices.size }}点</button>
      </div>

      <fieldset :disabled="busy">
        <template v-if="editedTrip">
          <div class="trip-actions">
            <label>起点 <select v-model="editedTrip.startKey"><option value="">选择起点</option><option v-for="anchor in context.anchors" :key="anchor.key" :value="anchor.key">{{ anchor.label }}</option></select></label>
            <label>终点 <select v-model="editedTrip.endKey"><option value="">选择终点</option><option v-for="anchor in context.anchors" :key="anchor.key" :value="anchor.key">{{ anchor.label }}</option></select></label>
            <label><input v-model="editedTrip.acceptsInsertions" type="checkbox" /> 接收待分配点</label>
            <button v-if="trips.length > 1" type="button" class="secondary" @click="removeTrip(activeTrip)">删除本趟</button>
          </div>
          <div class="trip-actions">
            <label>开始时间 <input v-model="editedTrip.timeBegin" type="time" /></label>
            <label>结束时间 <input v-model="editedTrip.timeEnd" type="time" /></label>
          </div>
          <div class="trip-actions waypoint-entry">
            <strong>坐标途经点（BD-09）</strong>
            <input v-model.trim="waypointName" aria-label="途经点名称" placeholder="名称（可选）" />
            <input v-model.number="longitude" type="number" step="any" aria-label="经度" placeholder="经度" />
            <input v-model.number="latitude" type="number" step="any" aria-label="纬度" placeholder="纬度" />
            <button type="button" class="secondary" @click="addWaypoint">添加途经点</button>
          </div>
          <ol v-if="editedTrip.waypoints.length">
            <li v-for="(point, index) in editedTrip.waypoints" :key="point.facilityId">{{ point.facilityName }} · {{ point.longitude }}, {{ point.latitude }}
              <button type="button" class="secondary" @click="editedTrip.waypoints.splice(index, 1)">删除</button>
            </li>
          </ol>
        </template>
        <p v-else>这里显示尚未归入任何趟的点。点击“按位置分配剩余点”完成地理分组，也可切换到某趟手动勾选。</p>
        <div class="trip-actions">
          <input v-model.trim="query" type="search" placeholder="搜索点位" aria-label="搜索点位" />
          <button v-if="editedTrip" type="button" class="secondary" @click="selectVisible(true)">勾选当前列表</button>
          <button v-if="editedTrip" type="button" class="secondary" @click="selectVisible(false)">取消当前列表勾选</button>
        </div>
        <ol class="point-list split-point-list assignment-point-list">
          <li v-for="{ point, index } in visiblePoints" :key="index">
            <label class="assignment-point-option">
              <input v-if="editedTrip" type="checkbox" :checked="activeSelection.includes(index)" @change="togglePoint(index, $event.target.checked)" />
              <span>{{ pointName(point) }} <em class="assignment-frequency">频次 {{ point.frequencyLabel }}</em>
                <small>{{ pointRestrictionLabel(point) }} · {{ formatWeight(point.estimatedWeightKg) }}<template v-if="point.containerInfo"> · 桶 {{ point.containerInfo }}</template></small>
              </span>
            </label>
          </li>
        </ol>
      </fieldset>
      <button type="button" :disabled="busy" @click="generate">{{ busy ? '正在计算道路…' : '生成各趟路线' }}</button>
    </template>

    <template v-else>
      <div class="trip-actions">
        <button type="button" v-if="!context.savedPlan" class="secondary" :disabled="busy" @click="editConfiguration">返回配置</button>
        <button v-if="context.savedPlan" type="button" :disabled="busy || !queue.length" @click="insertNext">{{ busy ? '正在计算道路…' : '插入下一个点' }}</button>
        <button v-if="context.savedPlan" type="button" class="secondary" :disabled="busy || !history.length" @click="undo">回退一个点</button>
        <button type="button" :disabled="busy" @click="save">确认保存</button>
      </div>
      <details v-if="context.savedPlan" open>
        <summary>插入顺序 · 待插入 {{ queue.length }} 点 · 已插入 {{ history.length }} 点</summary>
        <ol class="insertion-queue">
          <li v-for="(index, position) in queue" :key="index">
            {{ pointName(context.points[index]) }}
            <button type="button" class="secondary" :disabled="busy || position === 0" @click="moveQueue(position, -1)">上移</button>
            <button type="button" class="secondary" :disabled="busy || position === queue.length - 1" @click="moveQueue(position, 1)">下移</button>
          </li>
        </ol>
      </details>
      <p v-if="!context.savedPlan && queue.length" class="warning">仍有 {{ queue.length }} 个未分组点，返回配置可继续分配；保存时会保留待分配点。</p>
      <div class="flow-actual-distance-grid trip-mileage">
        <PlannedMileageCard :mileage="mileage" note="按每趟所选起终点统计。" />
      </div>
      <p class="muted">请用上移、下移调整整趟。每趟保留自己的起终点。配置时间仅用于点位归属；下方预计行程仍按整体出发时间连续计算。</p>
      <p v-if="disconnectedTrips.length" class="warning">第{{ disconnectedTrips.join('、') }}趟的起点与上一趟终点不同，趟间接驳道路未计入总里程。</p>
      <div class="trip-summary">
        <article v-for="(leg, index) in scheduled" :key="routes[index].id" class="multi-route-card">
          <div class="trip-actions">
            <strong>第{{ index + 1 }}趟 · {{ leg.pointCount }}点 · {{ formatKg(leg.weightKg) }} · {{ formatKm(leg.distance) }} · {{ leg.startTime }}—{{ leg.endTime }}</strong>
            <button type="button" class="secondary" :disabled="busy || index === 0" @click="moveTrip(index, -1)">上移</button>
            <button type="button" class="secondary" :disabled="busy || index === routes.length - 1" @click="moveTrip(index, 1)">下移</button>
            <small v-if="routes[index].timeBegin" class="muted">分配时段 {{ routes[index].timeBegin }}—{{ routes[index].timeEnd }}</small>
            <small v-if="!routes[index].acceptsInsertions" class="muted">本趟不接收待分配点</small>
            <small v-if="leg.weightKg > context.capacityKg + 1e-6" class="warning">超过额定载重</small>
            <small v-if="leg.violationCount" class="warning">时间窗冲突 {{ leg.violationCount }} 处</small>
          </div>
          <p>{{ leg.points.map(pointName).join(' → ') }}</p>
        </article>
      </div>
      <RouteMapPanel :original-points="[]" :optimized-points="scheduled.flatMap(leg => leg.points)"
        :route-layers="layers" :playback-choices="playbackChoices" :focus-legend-on-click="true"
        :show-original="false" optimized-label="全部趟次" />
    </template>
  </section>
</template>

<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import RouteMapPanel from './RouteMapPanel.vue'
import PlannedMileageCard from './PlannedMileageCard.vue'
import { summarizeSingleTripMileage } from '../singleTripDetours.js'
import { singleTripTimeline } from '../singleTripTimeWindow.js'
import { buildAssignedTripSavePayload, tripEndpoint, assignPointsByTripTime, assignPointsByTripLocation, pointRestrictionLabel, tripTimeRange } from '../assignedTripPlanning.js'

const props = defineProps({ context: { type: Object, required: true } })
const emit = defineEmits(['close', 'save'])
const context = props.context
let nextTripId = 0
let nextWaypointId = -1000
let controller
const trips = ref([])
const tripCount = ref(1)
const activeTrip = ref(0)
const remainingSelection = ref([])
const query = ref('')
const waypointName = ref('')
const longitude = ref('')
const latitude = ref('')
const routes = ref(context.initialRoutes || [])
const queue = ref(context.savedPlan ? context.points.map((_, index) => index) : [])
const history = ref([])
const busy = ref(false)
const error = ref('')
const status = ref('')
const allocationPending = ref([])

const editedTrip = computed(() => trips.value[activeTrip.value])
const assignedIndices = computed(() => new Set(trips.value.flatMap(trip => trip.indices)))
const selectedRemaining = computed(() => remainingSelection.value.filter(index => !assignedIndices.value.has(index)))
const activeSelection = computed(() => editedTrip.value?.indices || selectedRemaining.value)
const visiblePoints = computed(() => context.points.map((point, index) => ({ point, index })).filter(({ point, index }) =>
  (editedTrip.value || !assignedIndices.value.has(index)) && pointName(point).toLowerCase().includes(query.value.toLowerCase())))

const scheduled = computed(() => {
  let cursor = context.startMinutes
  return routes.value.map((route, index) => {
    const timeline = singleTripTimeline(route, {}, cursor, context.isViolation, undefined, false)
    cursor = timeline.endMinutes
    const leg = timeline.legs[0]
    const weightKg = leg.points.reduce((sum, point) => sum + (point.role === 'MIDDLE' ? Number(point.estimatedWeightKg || 0) : 0), 0)
    return { ...leg, no: index + 1, weightKg, acceptsInsertions: route.acceptsInsertions, timeBegin: route.timeBegin, timeEnd: route.timeEnd }
  })
})
const mileage = computed(() => summarizeSingleTripMileage(scheduled.value))
const disconnectedTrips = computed(() => routes.value.flatMap((route, index) => {
  if (index === 0) return []
  const previousEnd = routes.value[index - 1].points.at(-1)
  const start = route.points[0]
  return Number(start.longitude) === Number(previousEnd.longitude) &&
    Number(start.latitude) === Number(previousEnd.latitude) ? [] : [index + 1]
}))
const colors = ['#1976d2', '#f97316', '#109b62', '#a855f7', '#a26908']
const layers = computed(() => scheduled.value.map(leg => ({
  key: routes.value[leg.no - 1].id, label: `第${leg.no}趟`, color: colors[(leg.no - 1) % colors.length], points: leg.points, segments: leg.segments
})))
const playbackChoices = computed(() => [{ key: 'optimized', label: '全部趟次',
  paths: scheduled.value.flatMap(leg => leg.segments.map(segment => segment.path).filter(path => path?.length >= 2)) }])

function pointName(point) {
  return String(point.facilityName || point.facilityId || '未命名点位')
}

function formatKg(kg) {
  return Number(kg).toFixed(1) + ' kg'
}

function formatWeight(kg) {
  return kg == null ? '重量未知' : formatKg(kg)
}

function formatKm(meters) {
  return (meters / 1000).toFixed(2) + ' km'
}

function newTrip() {
  return {
    id: ++nextTripId,
    startKey: trips.value.at(-1)?.endKey || context.defaultStartKey,
    endKey: context.defaultEndKey,
    acceptsInsertions: true,
    timeBegin: '',
    timeEnd: '',
    indices: [],
    waypoints: []
  }
}

function addTrip() {
  trips.value.push(newTrip())
  activeTrip.value = trips.value.length - 1
  tripCount.value = trips.value.length
}

if (!context.savedPlan) addTrip()

function setTripCount() {
  const count = Number(tripCount.value)
  error.value = ''
  if (!Number.isSafeInteger(count) || count < 1) {
    error.value = '请输入正整数趟数。'
    return
  }
  if (trips.value.slice(count).some(trip => trip.indices.length || trip.waypoints.length)) {
    error.value = '要移除的趟次还有点位，请逐趟删除。'
    return
  }
  trips.value.splice(count)
  while (trips.value.length < count) trips.value.push(newTrip())
  activeTrip.value = Math.min(Math.max(activeTrip.value, 0), trips.value.length - 1)
}

function removeTrip(index) {
  trips.value.splice(index, 1)
  activeTrip.value = Math.min(index, trips.value.length - 1)
  tripCount.value = trips.value.length
}

function togglePoint(index, checked) {
  const selection = editedTrip.value?.indices || remainingSelection.value
  if (checked && !selection.includes(index)) selection.push(index)
  if (!checked && selection.includes(index)) selection.splice(selection.indexOf(index), 1)
  if (editedTrip.value && checked) remainingSelection.value = remainingSelection.value.filter(item => item !== index)
}

function selectVisible(checked) {
  for (const { index } of visiblePoints.value) togglePoint(index, checked)
}

function addWaypoint() {
  if (longitude.value === '' || latitude.value === '' || !Number.isFinite(longitude.value) || !Number.isFinite(latitude.value)
      || Math.abs(longitude.value) > 180 || Math.abs(latitude.value) > 90) {
    error.value = '请输入有效的经纬度。'
    return
  }
  editedTrip.value.waypoints.push({ facilityId: nextWaypointId--, longitude: longitude.value, latitude: latitude.value,
    facilityName: waypointName.value || `途经点 ${editedTrip.value.waypoints.length + 1}`, role: 'VIA', weightSource: 'ANCHOR' })
  error.value = ''
  waypointName.value = longitude.value = latitude.value = ''
}

async function run(message, work) {
  busy.value = true
  error.value = ''
  status.value = message
  controller = new AbortController()
  try {
    await work(controller.signal)
  } catch (err) {
    if (!controller.signal.aborted) error.value = err.message || String(err)
    status.value = ''
  } finally {
    busy.value = false
    controller = null
  }
}

function autoAssignLocation() {
  error.value = ''
  status.value = ''
  try {
    const result = assignPointsByTripLocation(trips.value, context.points, context.isViolation)
    trips.value.forEach((trip, index) => { trip.indices = result.indices[index] })
    remainingSelection.value = remainingSelection.value.filter(index => !result.indices.flat().includes(index))
    allocationPending.value = result.pending
    status.value = `按位置分组完成：本次分配 ${result.assignedCount} 点；${result.indices.map((items, index) => `第${index + 1}趟 ${items.length} 点`).join('、')}；待分配 ${result.pending.length} 点。`
  } catch (err) { error.value = err.message }
}

function autoAssign() {
  error.value = ''
  status.value = ''
  try {
    const result = assignPointsByTripTime(trips.value, context.points, context.isViolation)
    trips.value.forEach((trip, index) => { trip.indices = result.indices[index] })
    remainingSelection.value = remainingSelection.value.filter(index => !result.indices.flat().includes(index))
    allocationPending.value = result.pending
    status.value = `本次自动分配 ${result.assignedCount} 点；各趟现有 ${result.indices.map((items, index) => `第${index + 1}趟 ${items.length} 点`).join('、')}；待安排 ${result.pending.length} 点。`
  } catch (err) { error.value = err.message }
}

function generate() {
  return run('正在优化各趟必收点…', async signal => {
    trips.value.forEach(trip => { if (trip.timeBegin || trip.timeEnd) tripTimeRange(trip) })
    const inputs = trips.value.map(trip => ({
      acceptsInsertions: trip.acceptsInsertions,
      points: [
        tripEndpoint(context.anchors.find(anchor => anchor.key === trip.startKey), 'START'),
        ...trip.waypoints,
        ...trip.indices.map(index => ({ ...context.points[index], role: 'MIDDLE' })),
        tripEndpoint(context.anchors.find(anchor => anchor.key === trip.endKey), 'END')
      ]
    }))
    const result = await context.resolve(inputs, null, signal)
    if (signal.aborted) return
    routes.value = result.routes.map((route, index) => ({ ...route, id: trips.value[index].id, timeBegin: trips.value[index].timeBegin, timeEnd: trips.value[index].timeEnd, acceptsInsertions: inputs[index].acceptsInsertions }))
    queue.value = context.points.map((_, index) => index).filter(index => !assignedIndices.value.has(index))
    history.value = []
    status.value = `已生成 ${routes.value.length} 趟。`
  })
}

function insertNext() {
  if (!queue.value.length) return
  const index = queue.value[0]
  const point = context.points[index]
  return run(`正在寻找「${pointName(point)}」的最小增程位置…`, async signal => {
    const input = routes.value.map(({ points, acceptsInsertions }) => ({ points, acceptsInsertions }))
    const result = await context.resolve(input, { ...point, role: 'MIDDLE' }, signal)
    if (signal.aborted) return
    const previous = routes.value[result.tripIndex]
    history.value.push({ index, previous })
    routes.value[result.tripIndex] = { ...previous, ...result.routes[0] }
    queue.value.shift()
    status.value = `已将「${pointName(point)}」插入第${result.tripIndex + 1}趟，里程变化 ${formatKm(result.increaseMeters)}。`
  })
}

function undo() {
  const entry = history.value.pop()
  if (!entry) return
  const trip = routes.value.findIndex(route => route.id === entry.previous.id)
  routes.value[trip] = entry.previous
  queue.value.unshift(entry.index)
  error.value = ''
  status.value = `已回退「${pointName(context.points[entry.index])}」。`
}

function moveQueue(index, delta) {
  const [point] = queue.value.splice(index, 1)
  queue.value.splice(index + delta, 0, point)
}

function moveTrip(index, delta) {
  const [route] = routes.value.splice(index, 1)
  routes.value.splice(index + delta, 0, route)
  status.value = ''
}

function editConfiguration() {
  routes.value = []
  history.value = []
  status.value = ''
  error.value = ''
}

function save() {
  emit('save', buildAssignedTripSavePayload(scheduled.value, context, queue.value, disconnectedTrips.value))
}

onBeforeUnmount(() => controller?.abort())
</script>

<style scoped>
.assigned-trip-planning { padding: 16px; }
.trip-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.trip-tabs, fieldset, .waypoint-entry, details { margin: 12px 0; }
fieldset { min-width: 0; border: 1px solid #dce7f1; border-radius: 6px; }
.trip-actions input[type=number] { width: 120px; }
.assignment-point-list { max-height: 370px; overflow: auto; }
.insertion-queue { max-height: 280px; overflow: auto; }
.insertion-queue li { margin-block: 4px; }
.trip-mileage { margin-top: 12px; }
.trip-summary { display: grid; gap: 8px; margin-bottom: 12px; }
.trip-summary .multi-route-card { text-align: left; }
.trip-summary p { margin: 6px 0 0; }
</style>
