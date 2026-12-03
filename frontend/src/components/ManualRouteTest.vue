<template>
  <div class="manual-test-overlay" role="dialog" aria-modal="true" aria-label="手动调整测试">
    <section class="manual-test-dialog">
      <header><div><h2>手动调整测试 · {{ title }}</h2><p>{{ singleTripMode ? '调整完整基础路线顺序，不受当前卸料分段限制' : '只调整趟内点位顺序，不删除点位、不改变起终点和趟次归属' }}；{{ singleTripMode ? '确认应用后才重算卸料与每日跳点' : baseStage ? '确认后只更新本次联合规划的基础路线' : '仅计算不会覆盖原方案，点击“保存并替换”才应用' }}。</p></div><button :disabled="busy" @click="$emit('close')">关闭</button></header>
      <p v-if="!isExactMode">{{ singleTripMode ? '调整阶段只比较完整基础路线的道路里程与耗时；时间窗是未计中途卸料的乐观预检。应用最终顺序后，才重算卸料分段、每日跳点和最终时间窗。' : '只对比完整路线调整前后：道路里程优先，差异不足1米时比较总耗时；标记完整路线时间窗。不计算、不展示每日排班跳点，不保证全局最优。' }}</p>
      <div class="manual-test-controls">
        <label>调整模式 <select v-model="adjustmentMode" :disabled="busy" @change="changeAdjustmentContext"><option value="manual">手动拖动</option><option value="selected">选点自动调整</option><option value="twoOpt">2-opt 自动调整</option><option value="exact" :disabled="!!exactDisabledReason" :title="exactDisabledReason">全排列最短路线（≤10点）</option><option value="exactSegment">分段全排列</option></select></label>
        <label>{{ singleTripMode ? '编辑完整顺序' : '选择编辑趟次' }} <select v-model.number="tripIndex" :disabled="busy" @change="changeTrip"><option v-for="(route,index) in draft.routes" :key="index" :value="index">{{ route.vehicleName || '车辆' }} 第{{ route.tripNo || route.routeNo }}趟</option></select></label>
        <button :disabled="busy" @click="reset">恢复系统顺序</button>
        <button v-if="adjustmentMode === 'manual'" :disabled="busy" @click="calculate">{{ busy ? '正在计算…' : '确定并计算对比' }}</button>
        <button :disabled="busy || (adjustmentMode !== 'manual' && (!comparison || !selectedComparison))" @click="applyManual">{{ singleTripMode ? '应用最终顺序并重算卸料' : baseStage ? '更新基础路线（全部趟次）' : '保存并替换当前方案（全部趟次）' }}</button>
        <button v-if="!baseStage && !singleTripMode" :disabled="busy || (adjustmentMode !== 'manual' && (!comparison || !selectedComparison))" @click="saveManual">另存到方案库</button>
      </div>
      <p v-if="adjustmentMode !== 'exactSegment' && exactDisabledReason" class="muted">整趟全排列不可用：{{ exactDisabledReason }}。</p>
      <div v-if="isExactMode" class="manual-test-selection">
        <template v-if="adjustmentMode === 'exactSegment'">
          <p v-if="segmentEndIndex === null">在下方点位列表中选择一个分段终点。</p>
          <template v-else>
            <p>分段终点：第 {{ segmentEndIndex + 1 }} 个点 · {{ exactTrip.points[segmentEndIndex].facilityName || exactTrip.points[segmentEndIndex].facilityId }}。重排第 {{ segmentEndIndex - segmentSize + 1 }}～{{ segmentEndIndex }} 个点。</p>
            <label>终点前重排点数
              <select v-model.number="segmentSize" :disabled="busy" @change="changeAdjustmentContext">
                <option v-for="n in segmentLimit - 1" :key="n" :value="n + 1">{{ n + 1 }} 点</option>
              </select>
            </label>
          </template>
        </template>
        <p v-else>当前趟次 {{ exactPointCount }} 个可排序收运点，固定起终点和中间锚点。</p>
        <p>同时计算两种最短路线。时间窗按完整模板检查当前趟及同车后续趟次，不自动等待。</p>
        <button :disabled="busy || !canRunExact" @click="optimizeExactRouteOrder">开始全排列计算</button>
        <button v-if="autoRunning" @click="cancelSelection">取消计算</button>
        <button v-if="autoCandidate" :disabled="busy" @click="adoptSelectedCandidate">采用候选到编辑列表</button>
        <p v-if="autoMessage">{{ autoMessage }}</p>
      </div>
      <div v-if="adjustmentMode === 'selected'" class="manual-test-selection">
        <p>已选{{ selectedTokens.size }}点：{{ selectedNames.join('、') || '请勾选疑似不合理的收运点' }}。{{ singleTripMode ? '可在完整基础顺序的任意收运点间重排；中途卸料位置稍后重算。' : '只做趟内调整，不改变趟次归属；未选点保持相对顺序，不能跨越固定锚点。' }}</p>
        <button :disabled="busy" @click="selectTripPoints">{{ singleTripMode ? '全选完整路线收运点' : '全选当前趟收运点' }}</button>
        <button :disabled="busy" @click="selectedTokens = new Set()">清空选择</button>
        <button :disabled="busy || !selectedTokens.size" @click="optimizeSelection">开始优化所选点</button>
        <button v-if="autoRunning" @click="cancelSelection">取消计算</button>
        <button v-if="autoCandidate" :disabled="busy" @click="adoptSelectedCandidate">采用候选到编辑列表</button>
        <p v-if="autoMessage">{{ autoMessage }}</p>
      </div>
      <div v-if="adjustmentMode === 'twoOpt'" class="manual-test-selection">
        <p>{{ singleTripMode ? '在完整基础路线尝试区段反转；此阶段不按卸料分段和载重约束候选，时间窗仅是未卸料的乐观预检。' : '优化当前选中趟次：逐个尝试连续区段反转，采用里程更短（差异不足1米时耗时更少）且通过完整路线时间窗、载重和工作时长检查的候选；不跨固定锚点。' }}</p>
        <label>搜索时限 <select v-model.number="twoOptMinutes" :disabled="busy"><option :value="1">1分钟</option><option :value="5">5分钟</option><option :value="10">10分钟</option><option :value="30">30分钟</option></select></label>
        <button :disabled="busy" @click="optimizeTwoOptRoute">{{ singleTripMode ? '开始 2-opt 优化完整路线' : '开始 2-opt 优化当前趟' }}</button>
        <button v-if="autoRunning" @click="cancelSelection">取消计算</button>
        <button v-if="autoCandidate" :disabled="busy" @click="adoptSelectedCandidate">采用候选到编辑列表</button>
        <p>按所选时限搜索，不限制候选数量；没有进一步改善会提前结束。基准复算及在途道路请求另计；达到时限返回已检查结果，不保证全局最优。</p>
        <p v-if="autoMessage">{{ autoMessage }}</p>
      </div>
      <div v-if="autoRunning || autoProgress" class="manual-auto-progress" role="status">
        <strong>{{ autoRunning ? (isExactMode ? '全排列最短路线计算（可取消）' : adjustmentMode === 'twoOpt' ? '2-opt 区段反转搜索（可取消）' : '所选点一次重排（只计算完整路线，可取消）') : '本次完整路线对比已完成' }}</strong>
        <p>{{ autoProgress?.message }}</p>
        <p v-if="autoProgress?.best">重排后完整路线：{{ distance(autoProgress.best.distance) }} · {{ minutes(autoProgress.best.duration) }}；时间窗冲突{{ autoProgress.best.timeWindowConflicts || 0 }}次（仅提示）。</p>
        <p>已运行{{ Math.floor(autoElapsed / 1000) }}秒。{{ isExactMode ? '' : adjustmentMode === 'twoOpt' ? '有改善就继续搜索；' : '不进行多轮完整路线候选搜索；' }}取消不会采用部分结果。</p>
        <progress v-if="autoRunning" aria-label="正在计算调整路线"></progress>
      </div>
      <p v-if="!isExactMode">{{ adjustmentMode === 'twoOpt' ? (singleTripMode ? '固定完整路线起终点，在全部收运点之间尝试区段反转；不按当前卸料分段限制。' : '固定当前趟次起终点和中间锚点，尝试区段反转；其他趟次保持顺序，完整路线统一复算。') : adjustmentMode === 'selected' ? (singleTripMode ? '取出所选点，按基础道路增程最小的位置重新插入；未选点保持相对顺序。' : '取出所选点，按道路增程最小的位置逐个重新插入一次；未选点保持相对顺序，不跨趟、不跨固定锚点。') : '拖动点位到目标行的上方或下方调整顺序，也可使用前移／后移按钮。固定锚点不能移动或跨越；拖动后需点击“确定并计算对比”。' }}</p>
      <p>{{ singleTripMode ? '应用时将重新计算完整模板和每日跳点的卸料段、道路与时间窗；最终仍有超窗会标记，不会冒充通过。' : baseStage ? '更新后的基础路线将用于第二阶段插入时间窗点；当前正式方案不会改变。仅在开始插入之前可以修改。' : '“保存并替换”会将手动路线应用到当前方案的地图、统计与导出；“另存到方案库”独立持久保存。不论是否更优、是否超窗都允许操作，超窗提示仍保留。' }}{{ isExactMode ? '请先点击“开始全排列计算”取得候选，再保存或采用到编辑列表。' : adjustmentMode === 'twoOpt' ? '请先点击“开始 2-opt 优化当前趟”生成预览，再保存或采用到编辑列表。' : adjustmentMode === 'selected' ? '请先点击“开始优化所选点”取得候选；采用到编辑列表后会切回手动拖动模式，可继续编辑和复算。' : '尚未计算时会先计算，失败则保留编辑内容。' }}</p>
      <div class="manual-test-editor">
        <div v-for="(point,index) in draft.routes[tripIndex].points" :key="point.manualToken" class="manual-test-point" :class="{ 'is-dragging': dragging?.index === index, 'drop-before': dropTarget?.index === index && !dropTarget.after, 'drop-after': dropTarget?.index === index && dropTarget.after, 'exact-segment-point': isSegmentPoint(index), 'exact-segment-end': adjustmentMode === 'exactSegment' && segmentEndIndex === index }" :draggable="adjustmentMode === 'manual' && !busy && movable(index)" @dragstart="startDrag($event,index)" @dragover="overDrag($event,index)" @drop="dropPoint($event,index)" @dragend="clearDrag">
          <span><input v-if="adjustmentMode === 'selected'" type="checkbox" :checked="selectedTokens.has(point.manualToken)" :disabled="busy || !movable(index)" @change="toggleSelected(point.manualToken)" /><span v-if="movable(index)" class="drag-handle" aria-hidden="true">⠿</span>{{ index + 1 }}. {{ point.facilityName || point.facilityId }} <small>{{ windowLabel(point) }}</small></span>
          <div><button v-if="adjustmentMode === 'exactSegment'" type="button" :disabled="busy || exactSegmentLimit(exactTrip, index) < 2" :aria-pressed="segmentEndIndex === index" :title="exactSegmentLimit(exactTrip, index) < 2 ? '前方不足两个连续可排序点' : ''" @click="chooseSegmentEnd(index)">{{ segmentEndIndex === index ? '分段终点' : '设为分段终点' }}</button><span v-else-if="!movable(index)">固定锚点</span><template v-else-if="adjustmentMode === 'manual'"><button :disabled="busy || index === 1 || draft.routes[tripIndex].points[index - 1].weightSource === 'ANCHOR'" @click="move(index,-1)">前移</button><button :disabled="busy || index === draft.routes[tripIndex].points.length - 2 || draft.routes[tripIndex].points[index + 1].weightSource === 'ANCHOR'" @click="move(index,1)">后移</button></template></div>
        </div>
      </div>
      <p v-if="busy">{{ progress }}</p><p v-if="error" class="manual-test-error">{{ error }}</p>
      <template v-if="isExactMode && exactResult">
        <div class="manual-test-results exact-test-results">
          <article v-for="card in exactCards" :key="card.key" :class="{ 'exact-original': card.key === 'original', 'exact-active': exactChoice === card.key }">
            <h3>{{ card.label }}</h3>
            <template v-if="card.route">
              <p>{{ distance(card.route.distance) }} · {{ minutes(card.route.durationMinutes) }} · 当前趟超窗{{ card.route.points.filter(point => point.timeWindowViolation).length }}处 · 完整模板超窗{{ card.violations }}处</p>
              <p v-if="card.key !== 'original'">比原路线 {{ signedDistance(card.route.distance - exactCards[0].route.distance) }}</p>
              <label v-if="card.key !== 'original'" class="exact-choice">
                <input type="radio" name="exact-route-candidate" :checked="exactChoice === card.key" :disabled="busy" @change="chooseExactCandidate(card.key)" />选用此候选
              </label>
              <RouteMapPanel :key="calculationId + '-' + card.key" :view-link="comparisonViewLink" :original-points="[]" :optimized-points="card.points" :optimized-segments="card.route.roadSegments" :show-original="false" :optimized-label="card.label" />
              <div class="manual-test-arrivals"><table><thead><tr><th>顺序</th><th>点位</th><th>时间窗</th><th>到达</th><th>校验</th></tr></thead>
                <tbody><tr v-for="point in card.route.points" :key="point.manualToken" :class="{ conflict: point.timeWindowViolation }"><td>{{ point.order }}</td><td>{{ point.facilityName || point.facilityId }}</td><td>{{ windowLabel(point) || '—' }}</td><td>{{ point.comparisonArrivalTime }}</td><td>{{ point.timeWindowViolation ? '超窗' : point.role === 'MIDDLE' ? '通过' : '起终点' }}</td></tr></tbody>
              </table></div>
            </template>
            <p v-else>当前发车时间下，没有满足本趟及同车后续趟次时间窗的顺序。</p>
          </article>
        </div>
      </template>
      <template v-else-if="comparison">
        <h3>{{ comparison.verdict.message }}</h3>
        <p>{{ singleTripMode ? '未计中途卸料的基础路线预检：' : '模板及所校验场景合计：' }}{{ selectedComparison ? '基准' : '系统' }}{{ comparison.generatedConflicts }}次冲突，{{ selectedComparison ? '候选' : '手动' }}{{ comparison.manualConflicts }}次冲突。绿色/红色表示相对比较结果；{{ singleTripMode ? '应用后才会重算卸料和每日时间窗，此处通过不代表最终通过。' : '不能代替时间窗校验；红色点位为到达超窗。' }}</p>
        <label v-if="comparison.scenarios.length > 1">对比场景 <select v-model.number="scenarioIndex"><option v-for="(scenario,index) in comparison.scenarios" :value="index" :key="scenario.day">{{ scenario.label }} · 系统{{ scenario.generated.violations }} / 手动{{ scenario.manual.violations }}处冲突</option></select></label>
        <p>本场景总里程差（手动－系统）：{{ signedDistance(scenario.manual.distance - scenario.generated.distance) }}；总耗时差：{{ signedMinutes(scenario.manual.duration - scenario.generated.duration) }}。</p>
        <p>两侧地图拖动、缩放同步。右侧紫色点标记本次勾选、亲手挪动、2-opt或全排列改变位置的点；若这些点超窗，则加红色描边。路线颜色仍表示比较结果。</p>
        <div class="manual-test-results">
          <article v-for="side in ['generated','manual']" :key="side" :style="{ borderColor: color(side) }">
            <h3 :style="{ color: color(side) }">{{ baseStage ? (side === 'generated' ? '原基础路线' : '调整后基础路线') : selectedComparison ? (side === 'generated' ? '调整前路线（本次编辑基准）' : candidateLabel) : (side === 'generated' ? '系统生成路线（原序道路复算）' : '手动调整路线') }}</h3>
            <p>{{ singleTripMode ? '基础路线（未计卸料）：' : '全部趟次合计：' }}{{ distance(scenario[side].distance) }} · {{ minutes(scenario[side].duration) }} · 时间窗冲突{{ scenario[side].violations }}处<template v-if="scenario[side].missing"> · 应收未分配{{ scenario[side].missing }}点</template></p>
            <p>当前展示第{{ selectedRoute(side).tripNo || selectedRoute(side).routeNo }}趟：{{ distance(selectedRoute(side).distance) }} · {{ minutes(selectedRoute(side).durationMinutes) }}</p>
            <RouteMapPanel :key="`${calculationId}-${scenarioIndex}-${tripIndex}-${side}`" :view-link="comparisonViewLink" :original-points="[]" :optimized-points="mapPoints(side)" :optimized-segments="selectedRoute(side).roadSegments" :show-original="false" :optimized-label="selectedComparison ? (side === 'generated' ? '调整前基准' : candidateLabel) : (side === 'generated' ? '系统路线' : '手动路线')" :optimized-color="color(side)" :marker-color="color(side)" />
            <div class="manual-test-arrivals"><table><thead><tr><th>顺序</th><th>点位</th><th>时间窗</th><th>到达</th><th>校验</th></tr></thead><tbody><tr v-for="point in selectedRoute(side).points" :key="point.manualToken" :class="{ conflict: point.timeWindowViolation }"><td>{{ point.order }}</td><td>{{ point.facilityName || point.facilityId }}</td><td>{{ windowLabel(point) || '—' }}</td><td>{{ point.comparisonArrivalTime }}</td><td>{{ point.timeWindowViolation ? '超窗' : point.role === 'MIDDLE' ? '通过' : '起终点' }}</td></tr></tbody></table></div>
          </article>
        </div>
      </template>
    </section>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import RouteMapPanel from './RouteMapPanel.vue'
import { createMapViewLink, markSelectedPoints } from '../comparisonMap.js'
import { buildManualComparison, buildManualSavePayload, COMPARISON_COLORS, createManualDraft, moveManualPoint, reorderManualPoint } from '../manualRouteTest.js'
import { optimizeTwoOpt } from '../twoOptAdjustment.js'
import { adjustablePoint, adjustSelectedOnce } from '../selectedPointAdjustment.js'
import { exactOrderUnavailableReason, exactSegmentLimit, optimizeExactRoute } from '../exactRouteAdjustment.js'

const props = defineProps({ initialAdjustmentMode: { type: String, default: 'manual' }, initialSelectAll: { type: Boolean, default: false }, singleTripMode: { type: Boolean, default: false }, result: Object, options: Object, saveContext: Object, applyResult: Function, baseStage: { type: Boolean, default: false }, scheduleDays: { type: Array, default: () => [] }, title: String, initialRouteNo: Number, resolveRoad: Function, resolveSelection: Function, comparisonRoad: Function, resolveExact: Function, buildSchedules: Function, isViolation: Function })
const emit = defineEmits(['close', 'save'])
const original = createManualDraft(props.result)
const draft = ref(createManualDraft(props.result))
const tripIndex = ref(Math.max(0, draft.value.routes.findIndex(route => Number(route.routeNo) === Number(props.initialRouteNo))))
const busy = ref(false), progress = ref(''), error = ref(''), comparison = ref(null), scenarioIndex = ref(0), calculationId = ref(0)
let requestId = 0
const twoOptMinutes = ref(5)
const adjustmentMode = ref(props.initialAdjustmentMode), selectedTokens = ref(new Set()), autoRunning = ref(false), autoCandidate = ref(null), autoProgress = ref(null), autoMessage = ref(''), selectedComparison = ref(false), autoElapsed = ref(0)
const segmentEndIndex = ref(null), segmentSize = ref(5)
const isExactMode = computed(() => ['exact', 'exactSegment'].includes(adjustmentMode.value))
const exactTrip = computed(() => draft.value.routes[tripIndex.value])
const segmentLimit = computed(() => exactSegmentLimit(exactTrip.value, segmentEndIndex.value))
const canRunExact = computed(() => adjustmentMode.value === 'exactSegment'
  ? segmentSize.value >= 2 && segmentSize.value <= segmentLimit.value : !exactDisabledReason.value)
const isSegmentPoint = index => adjustmentMode.value === 'exactSegment' && segmentEndIndex.value !== null
  && index >= segmentEndIndex.value - segmentSize.value && index < segmentEndIndex.value
const exactResult = ref(null), exactChoice = ref('')
const exactCards = computed(() => {
  if (!exactResult.value) return []
  const { distance, timeWindow } = exactResult.value
  const makeCard = (key, label, summary, changedTokens = []) => {
    const route = summary?.result.routes[tripIndex.value]
    return { key, label, route, violations: summary?.violations,
      points: route ? markSelectedPoints(route.points, new Set(changedTokens)) : [] }
  }
  return [
    makeCard('original', '原路线（本次编辑基准）', distance.comparison.scenarios[0].generated),
    makeCard('distance', '不考虑时间窗 · 里程最短', distance.comparison.scenarios[0].manual, distance.changedTokens),
    makeCard('timeWindow', '满足时间窗 · 里程最短', timeWindow?.comparison.scenarios[0].manual, timeWindow?.changedTokens)
  ]
})
const exactPointCount = computed(() => draft.value.routes[tripIndex.value].points.slice(1, -1).filter(adjustablePoint).length)
const exactDisabledReason = computed(() => exactOrderUnavailableReason(draft.value.routes[tripIndex.value]))
const candidateLabel = computed(() => isExactMode.value ? '全排列最短路线候选'
  : adjustmentMode.value === 'twoOpt' ? '2-opt 调整候选' : '选点调整候选')
const markedTokens = ref(new Set())
let autoController = null, autoTimer = null
const selectedNames = computed(() => draft.value.routes.flatMap(route => route.points).filter(point => selectedTokens.value.has(point.manualToken)).map(point => point.facilityName || point.facilityId))
function toggleSelected(token) { const next = new Set(selectedTokens.value); next.has(token) ? next.delete(token) : next.add(token); selectedTokens.value = next }
function selectTripPoints() { selectedTokens.value = new Set([...selectedTokens.value, ...draft.value.routes[tripIndex.value].points.slice(1,-1).filter(adjustablePoint).map(point => point.manualToken)]) }
if (props.initialSelectAll) selectTripPoints()
function clearAutoResult() {
  autoCandidate.value = null
  autoMessage.value = ''
  autoProgress.value = null
  selectedComparison.value = false
  exactResult.value = null
  exactChoice.value = ''
}
function cancelSelection() { autoController?.abort() }
function adoptSelectedCandidate() {
  if (busy.value || !autoCandidate.value) return
  draft.value = JSON.parse(JSON.stringify(autoCandidate.value))
  autoCandidate.value = null
  adjustmentMode.value = 'manual'
  clearDrag()
  autoMessage.value = '候选已放入编辑列表并切回手动拖动；尚未替换当前方案，可继续调整和计算对比。'
}
async function optimizeSelection() {
  if (busy.value || !selectedTokens.value.size) return
  const id = ++requestId, started = Date.now()
  const before = JSON.parse(JSON.stringify(draft.value))
  busy.value = autoRunning.value = true; error.value = ''; comparison.value = null; clearAutoResult()
  autoController = new AbortController(); autoElapsed.value = 0
  autoTimer = setInterval(() => { autoElapsed.value = Date.now() - started }, 1000)
  try {
    const result = await adjustSelectedOnce({ draft: before, selectedTokens: [...selectedTokens.value], options: props.options,
      resolveSelection: props.resolveSelection, resolveRoad: props.comparisonRoad, buildSchedules: props.buildSchedules, isViolation: props.isViolation, signal: autoController.signal,
      onProgress: value => { if (id === requestId) { autoProgress.value = value; progress.value = value.message } } })
    if (id !== requestId) return
    comparison.value = result.comparison; selectedComparison.value = true; scenarioIndex.value = 0; calculationId.value++
    markedTokens.value = new Set(selectedTokens.value)
    autoMessage.value = result.message
    comparison.value.verdict.message = result.message
    autoCandidate.value = result.candidate
  } catch (err) { if (id === requestId) { error.value = err.name === 'AbortError' ? '已取消，开始前的编辑内容保留；未采用部分结果。' : `选点调整失败，原方案未改变：${err.message || String(err)}`; clearAutoResult() } }
  finally { clearInterval(autoTimer); autoElapsed.value = Date.now() - started; if (id === requestId) busy.value = autoRunning.value = false }
}
function changeAdjustmentContext() {
  clearDrag(); comparison.value = null; clearAutoResult(); error.value = ''
}
function chooseSegmentEnd(index) {
  const limit = exactSegmentLimit(exactTrip.value, index)
  if (busy.value || limit < 2 || segmentEndIndex.value === index) return
  segmentEndIndex.value = index
  segmentSize.value = Math.min(segmentSize.value, limit)
  changeAdjustmentContext()
}
function changeTrip() {
  segmentEndIndex.value = null
  if (!isExactMode.value) {
    clearDrag()
    return
  }
  changeAdjustmentContext()
  if (adjustmentMode.value === 'exact' && exactDisabledReason.value) adjustmentMode.value = 'manual'
}
function chooseExactCandidate(key) {
  const selected = exactResult.value?.[key]
  if (!selected) return
  exactChoice.value = key
  comparison.value = selected.comparison
  selectedComparison.value = true
  scenarioIndex.value = 0
  markedTokens.value = new Set(selected.changedTokens)
  autoCandidate.value = selected.candidate
}
async function optimizeExactRouteOrder() {
  if (busy.value || !canRunExact.value) return
  const id = ++requestId
  const started = Date.now()
  const before = JSON.parse(JSON.stringify(draft.value))
  busy.value = autoRunning.value = true
  error.value = ''
  comparison.value = null
  clearAutoResult()
  autoController = new AbortController()
  autoElapsed.value = 0
  autoTimer = setInterval(() => { autoElapsed.value = Date.now() - started }, 1000)
  try {
    const result = await optimizeExactRoute({
      draft: before, routeIndex: tripIndex.value, options: props.options,
      reorderRange: adjustmentMode.value === 'exactSegment'
        ? { startIndex: segmentEndIndex.value - segmentSize.value, endIndex: segmentEndIndex.value } : null,
      resolveExact: props.resolveExact, resolveRoad: props.resolveRoad, comparisonRoad: props.comparisonRoad,
      buildSchedules: props.buildSchedules, isViolation: props.isViolation, singleTripMode: props.singleTripMode, signal: autoController.signal,
      onProgress: value => { if (id === requestId) { autoProgress.value = value; progress.value = value.message } }
    })
    if (id !== requestId) return
    exactResult.value = result
    chooseExactCandidate(result.timeWindow ? 'timeWindow' : 'distance')
    autoProgress.value = { message: result.message }
    calculationId.value++
  } catch (err) {
    if (id === requestId) {
      error.value = err.name === 'AbortError' ? '全排列已取消，编辑内容保留。' : '全排列计算失败：' + (err.message || String(err))
      clearAutoResult()
    }
  } finally {
    clearInterval(autoTimer)
    autoElapsed.value = Date.now() - started
    if (id === requestId) busy.value = autoRunning.value = false
  }
}
async function optimizeTwoOptRoute() {
  if (busy.value) return
  const id = ++requestId, started = Date.now()
  const before = JSON.parse(JSON.stringify(draft.value)), activeTrip = tripIndex.value
  busy.value = autoRunning.value = true; error.value = ''; comparison.value = null; clearAutoResult()
  autoController = new AbortController(); autoElapsed.value = 0
  autoTimer = setInterval(() => { autoElapsed.value = Date.now() - started }, 1000)
  try {
    const result = await optimizeTwoOpt({ draft: before, routeIndex: activeTrip, options: props.options, timeLimitMs: twoOptMinutes.value * 60000,
      resolveRoad: props.resolveRoad, buildSchedules: props.buildSchedules, isViolation: props.isViolation, singleTripMode: props.singleTripMode, signal: autoController.signal,
      onProgress: value => { if (id === requestId) { autoProgress.value = value; progress.value = value.message } } })
    if (id !== requestId) return
    comparison.value = result.comparison; selectedComparison.value = true; scenarioIndex.value = 0; calculationId.value++
    markedTokens.value = new Set(result.changedTokens)
    autoMessage.value = result.message; comparison.value.verdict.message = result.message; autoCandidate.value = result.candidate
  } catch (err) {
    if (id === requestId) { error.value = err.name === 'AbortError' ? '已取消，编辑内容保留；未采用部分结果。' : `2-opt调整失败，原方案未改变：${err.message || String(err)}`; clearAutoResult() }
  } finally { clearInterval(autoTimer); autoElapsed.value = Date.now() - started; if (id === requestId) busy.value = autoRunning.value = false }
}
const dragging = ref(null), dropTarget = ref(null)
const movable = index => {
  const points = draft.value.routes[tripIndex.value].points
  return index > 0 && index < points.length - 1 && !['START', 'END'].includes(points[index].role) && points[index].weightSource !== 'ANCHOR'
}
function clearDrag() { dragging.value = null; dropTarget.value = null }
function startDrag(event, index) {
  if (busy.value || adjustmentMode.value !== 'manual' || !movable(index)) { event.preventDefault(); return }
  dragging.value = { route: tripIndex.value, index }
  event.dataTransfer.effectAllowed = 'move'
  event.dataTransfer.setData('text/plain', draft.value.routes[tripIndex.value].points[index].manualToken)
}
function dragDestination(event, index) {
  if (busy.value || !dragging.value || dragging.value.route !== tripIndex.value || !movable(index)) return null
  const rect = event.currentTarget.getBoundingClientRect()
  const after = event.clientY >= rect.top + rect.height / 2
  const from = dragging.value.index
  const to = index + (after ? 1 : 0) - (from < index + (after ? 1 : 0) ? 1 : 0)
  const points = draft.value.routes[tripIndex.value].points
  if (from === to || points.slice(Math.min(from,to), Math.max(from,to) + 1).some(point => ['START','END'].includes(point.role) || point.weightSource === 'ANCHOR')) return null
  return { index, after, to }
}
function overDrag(event, index) {
  dropTarget.value = dragDestination(event,index)
  if (dropTarget.value) { event.preventDefault(); event.dataTransfer.dropEffect = 'move' }
  // Scroll the editor when dragging near its edges.
  const editor = event.currentTarget.parentElement
  const rect = editor.getBoundingClientRect()
  if (dragging.value && event.clientY < rect.top + 35) editor.scrollTop -= 12
  else if (dragging.value && event.clientY > rect.bottom - 35) editor.scrollTop += 12
}
function dropPoint(event,index) {
  event.preventDefault()
  const target = dragDestination(event,index)
  const token = dragging.value?.route === tripIndex.value ? draft.value.routes[tripIndex.value].points[dragging.value.index].manualToken : null
  if (target && reorderManualPoint(draft.value,tripIndex.value,dragging.value.index,target.to)) { if (token) markedTokens.value = new Set([...markedTokens.value, token]); comparison.value = null; error.value = ''; clearAutoResult() }
  clearDrag()
}
onBeforeUnmount(() => { requestId++; autoController?.abort(); clearInterval(autoTimer) })
const scenario = computed(() => comparison.value?.scenarios[scenarioIndex.value])
const selectedRoute = side => scenario.value[side].result.routes[tripIndex.value]
const comparisonViewLink = createMapViewLink()
const mapPoints = side => side === 'manual' ? markSelectedPoints(selectedRoute('manual').points, markedTokens.value) : selectedRoute(side).points
const color = side => COMPARISON_COLORS[comparison.value.verdict[side]]
const distance = meters => `${(meters / 1000).toFixed(2)} km`
const minutes = value => `${Math.floor(Math.round(value) / 60)} h ${Math.round(value) % 60} min`
const signedDistance = value => `${value > 0 ? '+' : ''}${value.toFixed(2)} m`
const signedMinutes = value => `${value > 0 ? '+' : ''}${value.toFixed(2)} min`
const windowLabel = point => [point.allowTimeBegin || point.allowTimeEnd ? `允许 ${point.allowTimeBegin || '不限'}—${point.allowTimeEnd || '不限'}` : '', point.barredTimeBegin && point.barredTimeEnd ? `禁止 ${point.barredTimeBegin}—${point.barredTimeEnd}` : ''].filter(Boolean).join('；')
function move(index, direction) {
  if (busy.value || adjustmentMode.value !== 'manual') return
  const token = draft.value.routes[tripIndex.value].points[index]?.manualToken
  if (moveManualPoint(draft.value, tripIndex.value, index, direction)) { if (token) markedTokens.value = new Set([...markedTokens.value, token]); comparison.value = null; error.value = ''; clearAutoResult() }
}
function reset() { if (!busy.value) { segmentEndIndex.value = null; clearDrag(); draft.value = createManualDraft(props.result); comparison.value = null; error.value = ''; clearAutoResult(); selectedTokens.value = new Set(); markedTokens.value = new Set() } }
async function saveManual() {
  if (busy.value) return
  if (adjustmentMode.value !== 'manual' && (!comparison.value || !selectedComparison.value)) { error.value = '请先点击当前模式的优化按钮生成候选'; return }
  if (!comparison.value) await calculate()
  if (!comparison.value) return
  emit('save', buildManualSavePayload(comparison.value, props.saveContext || { title: props.title }, props.options, props.scheduleDays))
}
async function applyManual() {
  if (busy.value) return
  if (adjustmentMode.value !== 'manual' && (!comparison.value || !selectedComparison.value)) { error.value = '请先点击当前模式的优化按钮生成候选'; return }
  if (!comparison.value) await calculate()
  if (!comparison.value) return
  if (comparison.value.manualConflicts && !window.confirm(props.singleTripMode
    ? `基础路线预检有${comparison.value.manualConflicts}处时间窗冲突。应用后将重新计算卸料和每日时间窗，仍要应用吗？`
    : `当前候选在所校验场景有${comparison.value.manualConflicts}次时间窗冲突，仍要替换当前方案吗？`)) return
  busy.value = true; error.value = ''; progress.value = props.baseStage ? '正在更新第一阶段基础路线…' : '正在替换当前方案并刷新每日路线…'
  try {
    // Always apply the full manual result, never the currently selected daily mask.
    const full = comparison.value.scenarios.find(item => item.day === 0)
    await props.applyResult(full.manual.result, comparison.value.manualConflicts)
    emit('close')
  } catch (err) { error.value = `应用失败，编辑内容保留：${err.message || String(err)}` }
  finally { busy.value = false }
}
async function calculate() {
  if (busy.value || adjustmentMode.value !== 'manual') return
  const id = ++requestId
  busy.value = true; comparison.value = null; error.value = ''; clearAutoResult()
  try {
    const result = await buildManualComparison({ original, draft: draft.value, scheduleDays: [], options: props.options, resolveRoad: props.resolveRoad, buildSchedules: props.buildSchedules, isViolation: props.isViolation, onProgress: message => { if (id === requestId) progress.value = message } })
    if (id !== requestId) return
    if (props.singleTripMode) result.verdict.message = '完整基础路线对比完成；时间窗仅为未卸料的乐观预检，应用后按实际卸料与每日跳点复核。'
    comparison.value = result; scenarioIndex.value = 0; calculationId.value++
  } catch (err) { if (id === requestId) error.value = `对比失败，原方案未改变：${err.message || String(err)}` }
  finally { if (id === requestId) busy.value = false }
}
</script>

<style scoped>
.manual-test-overlay { position:fixed; inset:0; background:#0008; z-index:1100; display:flex; align-items:center; justify-content:center; }
.manual-test-dialog { background:white; padding:24px; border-radius:12px; width:min(1500px,96vw); max-height:94vh; overflow:auto; }
header { display:flex; justify-content:space-between; align-items:flex-start; gap:16px; }
h2,h3 { margin:8px 0; } p { margin:10px 0; line-height:1.6; }
.manual-test-controls { display:flex; align-items:center; flex-wrap:wrap; gap:12px; margin:12px 0; }
.manual-test-editor { max-height:280px; overflow:auto; border:1px solid #dbe3ee; border-radius:6px; }
.manual-auto-progress { position:sticky; top:0; z-index:2; padding:10px 14px; border:1px solid #bfdbfe; border-radius:8px; background:#eff6ff; }
.manual-auto-progress progress { width:100%; } .manual-test-selection button { margin-right:8px; }
.manual-test-point { display:flex; justify-content:space-between; align-items:center; padding:8px 12px; gap:10px; border-bottom:1px solid #edf2f7; }
.manual-test-point small { color:#64748b; margin-left:10px; } .manual-test-point button { margin-left:6px; }
.manual-test-point[draggable="true"] { cursor:grab; } .drag-handle { color:#64748b; margin-right:10px; }
.manual-test-point.is-dragging { opacity:.45; } .manual-test-point.drop-before { box-shadow:inset 0 3px #2563eb; } .manual-test-point.drop-after { box-shadow:inset 0 -3px #2563eb; }
.manual-test-results { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:16px; margin-top:12px; }
.manual-test-results article { min-width:0; padding:12px; border:2px solid; border-radius:8px; }
.exact-test-results article { border-color:#dbe3ee; }
.exact-test-results .exact-original { grid-column:1 / -1; }
.exact-test-results .exact-active { border-color:#2563eb; }
.manual-test-point.exact-segment-point { background:#eff6ff; }
.manual-test-point.exact-segment-end { background:#dbeafe; }
.exact-choice { display:inline-flex; gap:6px; align-items:center; margin:0 0 8px; }
.manual-test-arrivals { overflow:auto; max-height:350px; } table { width:100%; border-collapse:collapse; } td,th { padding:8px; text-align:left; border-bottom:1px solid #e2e8f0; }
.conflict,.manual-test-error { color:#dc2626; } .conflict { background:#fff1f2; }
@media(max-width:1000px) { .manual-test-results { grid-template-columns:1fr; } }
</style>
