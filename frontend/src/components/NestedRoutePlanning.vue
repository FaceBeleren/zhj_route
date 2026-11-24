<template>
  <section class="panel nested-planning">
    <div class="panel-head"><h2>多尺度嵌套规划</h2><button class="secondary" @click="$emit('close')">收起</button></div>
    <p>选择任意原始点作为父节点，为其他点设置上级，或添加内部点。业务点位保留；外层换点、换时间窗方案均以顶层子树为整体。</p>
    <div class="nested-toolbar">
      <button @click="save">保存本机草稿</button><button @click="download(false)">导出配置</button>
      <label class="nested-file">导入配置<input type="file" accept="application/json,.json" @change="loadFile" /></label>
      <button class="secondary" @click="reset">恢复原始点位</button>
      <label><input v-model="road" type="checkbox" />使用实际道路</label><label><input v-model="fixedTopLevelOrder" type="checkbox" />固定顶层当前顺序</label>
      <label>出发时间<input v-model="departure" type="time" /></label>
      <label>缺耗时时估算速度<input v-model.number="speed" type="number" min="1" max="150" />km/h</label>
    </div>
    <p class="nested-note">草稿仅保存在当前浏览器，可导出迁移。默认起终点取原路线首末点坐标，原始点位仍全部作为任务保留；可在下方单独设置起终点。</p>
    <div class="nested-anchors"><label v-for="key in ['start','end']" :key="key">{{ key === 'start' ? '起点' : '终点' }} 经度<input v-model.number="anchors[key].longitude" type="number" step="any" />纬度<input v-model.number="anchors[key].latitude" type="number" step="any" /></label></div>
    <div class="table-wrap"><table><thead><tr><th>点位层级</th><th>上级节点</th><th>作业分钟</th><th>内部点位</th></tr></thead><tbody>
      <tr v-for="row in visibleRows" :key="row.node.id">
        <td><span :style="{ paddingLeft: `${row.depth * 18}px` }"><button class="secondary" @click="toggle(row.node.id)">{{ collapsed.has(row.node.id) ? '＋' : '－' }}</button> {{ row.node.point.facilityName }} <small>{{ row.node.originalKey ? '原始点' : '内部点' }}</small></span></td>
        <td><select v-model="row.node.parentId"><option value="">顶层</option><option v-for="parent in parentChoices(row.node)" :key="parent.id" :value="parent.id">{{ parent.point.facilityName }}</option></select></td>
        <td><input v-model.number="row.node.serviceMinutes" type="number" min="0" /></td>
        <td><template v-if="!row.node.parentId"><button class="secondary" @click="moveTop(row.node,-1)">整体上移</button><button class="secondary" @click="moveTop(row.node,1)">整体下移</button></template><button class="secondary" @click="addChild(row.node)">添加下级</button><button class="secondary" @click="editing = row.node.id">配置坐标 / 进出口 / 时间窗</button><button v-if="!row.node.originalKey && !hasChildren(row.node.id)" class="secondary" @click="remove(row.node)">删除</button></td>
      </tr>
    </tbody></table></div>
    <fieldset v-if="editNode" class="nested-editor"><legend>{{ editNode.point.facilityName }} · 配置</legend>
      <label>名称<input v-model="editNode.point.facilityName" :disabled="!!editNode.originalKey" /></label>
      <label>原坐标经度<input v-model.number="editNode.point.longitude" type="number" step="any" :disabled="!!editNode.originalKey" /></label>
      <label>纬度<input v-model.number="editNode.point.latitude" type="number" step="any" :disabled="!!editNode.originalKey" /></label>
      <label v-if="hasChildren(editNode.id)"><input v-model="editNode.serviceAtPoint" type="checkbox" />区域内仍需访问父点原坐标</label>
      <div v-for="kind in ['entrances','exits']" :key="kind"><strong>{{ kind === 'entrances' ? '候选入口' : '候选出口' }}（留空使用原坐标）</strong>
        <div v-for="(gate,index) in editNode[kind]" :key="index" class="nested-gate"><input v-model="gate.facilityName" placeholder="门名称" aria-label="门名称" /><input v-model.number="gate.longitude" type="number" step="any" placeholder="经度" aria-label="门经度" /><input v-model.number="gate.latitude" type="number" step="any" placeholder="纬度" aria-label="门纬度" /><button class="secondary" @click="editNode[kind].splice(index,1)">移除</button></div>
        <button class="secondary" :disabled="editNode[kind].length >= 8" @click="addGate(kind)">添加{{ kind === 'entrances' ? '入口' : '出口' }}</button>
      </div>
      <p>双向门请分别加入入口和出口列表；规划会比较全部组合。</p>
      <label v-for="field in windowFields" :key="field.key">{{ field.label }}<input v-model="editNode.point[field.key]" type="time" :disabled="!!editNode.originalKey" /></label>
      <p v-if="editNode.originalKey">原始业务坐标与时间窗只读并保留。上层方案调整不得覆盖下层业务约束。</p>
      <div v-if="!editNode.parentId"><strong>顶层整体时间窗方案（附加入场约束，保留下级原时间窗）</strong><label v-for="field in windowFields" :key="field.key">{{ field.label }}<input v-model="editNode.schemeWindow[field.key]" type="time" /></label></div>
      <button class="secondary" @click="editing = ''">完成配置</button>
    </fieldset>
    <div class="nested-toolbar"><button :disabled="busy || !nodes.length" @click="plan">{{ busy ? '逐层计算中…' : '计算多尺度路线' }}</button><button v-if="result" @click="download(true)">导出完整规划结果</button></div>
    <p v-if="message" role="status">{{ message }}</p><p v-if="error" class="nested-error" role="alert">{{ error }}</p>
    <template v-if="result">
      <p><strong>{{ (result.distance / 1000).toFixed(2) }} km · 行驶 {{ result.travelMinutes.toFixed(1) }} 分钟 · 作业 {{ result.serviceMinutes.toFixed(1) }} 分钟</strong></p>
      <p class="nested-error">当前仅验证里程、耗时与入场时间窗；载重容量、收运频次调度及时间窗内完成作业尚未验证，结果为候选预览。</p>
      <p>{{ statusText }}；{{ result.displayMode === 'ROAD' ? '道路里程' : '直线估算' }}，启发式结果，不保证全局最优。</p>
      <p v-if="result.estimatedTravelTime" class="nested-error">部分耗时按速度估算，需核实后执行。</p>
      <ul v-if="result.violations.length" class="nested-error"><li v-for="(conflict,i) in result.violations" :key="i">{{ conflict.facilityName }}：候选到达时间 {{ time(conflict.arrivalMinutes) }} 与时间窗冲突</li></ul>
      <div class="table-wrap"><table><thead><tr><th>节点</th><th>选定入口</th><th>选定出口</th><th>候选组合数</th></tr></thead><tbody><tr v-for="choice in selectedNodes" :key="choice.nodeId"><td>{{ nodeName(choice.nodeId) }}</td><td>{{ gateName(choice.entrance) }}</td><td>{{ gateName(choice.exit) }}</td><td>{{ result.nodeResults.find(n => n.nodeId === choice.nodeId)?.variants.length }}</td></tr></tbody></table></div>
      <RouteMapPanel :original-points="[]" :optimized-points="result.points" :optimized-segments="result.segments" :show-original="false" :show-playback="true" optimized-label="多尺度完整展开路线" />
      <details><summary>完整执行顺序（含各级入口和出口）</summary><ol><li v-for="(point,i) in result.points" :key="i">{{ nodeName(point.nodeId) }} · {{ eventName(point.event) }} · {{ point.facilityName }} <span v-if="point.arrivalMinutes != null">{{ time(point.arrivalMinutes) }}</span></li></ol></details>
    </template>
  </section>
</template>
<script setup>
import { computed, ref, watch } from 'vue'
import RouteMapPanel from './RouteMapPanel.vue'
const props = defineProps({ routeId: [String, Number], points: { type: Array, default: () => [] } })
defineEmits(['close'])
const nodes = ref([]), anchors = ref({ start: {}, end: {} }), road = ref(true), departure = ref(''), speed = ref(25)
const fixedTopLevelOrder = ref(false)
const editing = ref(''), collapsed = ref(new Set()), busy = ref(false), result = ref(null), error = ref(''), message = ref('')
const windowFields = [{ key: 'allowTimeBegin', label: '允许开始' }, { key: 'allowTimeEnd', label: '允许结束' }, { key: 'barredTimeBegin', label: '禁入开始' }, { key: 'barredTimeEnd', label: '禁入结束' }]
const clone = value => JSON.parse(JSON.stringify(value))
const storageKey = () => `nested-route-v1:${props.routeId}`
const signature = () => JSON.stringify(props.points.map(p => [p.sourceFacilityId ?? p.facilityId, p.longitude, p.latitude, ...windowFields.map(f => p[f.key])]))
function reset() {
  nodes.value = props.points.map((point,index) => ({ id: `original-${index}`, originalKey: `original-${index}`, parentId: '', point: clone(point), entrances: [], exits: [], serviceMinutes: 0, serviceAtPoint: false, schemeWindow: {} }))
  anchors.value = { start: clone(props.points[0] || {}), end: clone(props.points.at(-1) || {}) }
  editing.value = ''; result.value = null; error.value = ''; message.value = ''; collapsed.value = new Set()
}
function definition() { return { schemaVersion: 1, routeId: props.routeId, signature: signature(), nodes: clone(nodes.value), anchors: clone(anchors.value), road: road.value, fixedTopLevelOrder: fixedTopLevelOrder.value, departure: departure.value, speed: speed.value } }
function restore(data) {
  if (data.schemaVersion !== 1 || data.signature !== signature() || !Array.isArray(data.nodes) || data.nodes.length > 500) throw new Error('配置与当前路线原始点位不匹配，请重新关联。')
  const ids = new Set(data.nodes.map(n => n.id))
  if (ids.size !== data.nodes.length) throw new Error('配置包含重复节点')
  for (const node of data.nodes) {
    if (!node.point || !Array.isArray(node.entrances) || !Array.isArray(node.exits)) throw new Error('节点配置不完整')
    const visited = new Set([node.id]); let current = node
    while (current.parentId) { if (visited.has(current.parentId)) throw new Error('配置包含循环关系'); visited.add(current.parentId); current = data.nodes.find(n => n.id === current.parentId); if (!current) throw new Error('配置父节点不存在') }
  }
  for (const node of data.nodes) node.schemeWindow ||= {}
  nodes.value = clone(data.nodes); fixedTopLevelOrder.value = !!data.fixedTopLevelOrder; anchors.value = clone(data.anchors); road.value = data.road !== false; departure.value = data.departure || ''; speed.value = data.speed || 25
  result.value = null; editing.value = ''
}
watch(() => [props.routeId, props.points], () => { reset(); try { const raw = localStorage.getItem(storageKey()); if (raw) { restore(JSON.parse(raw)); message.value = '已恢复当前路线的本机草稿' } } catch (e) { error.value = e.message } }, { immediate: true })
watch(nodes, () => { for (const n of nodes.value) if (n.parentId && Object.keys(n.schemeWindow || {}).length) n.schemeWindow = {} }, { deep: true })
watch([nodes, anchors, road, departure, speed, fixedTopLevelOrder], () => { result.value = null }, { deep: true, flush: 'sync' })
const editNode = computed(() => nodes.value.find(n => n.id === editing.value))
const visibleRows = computed(() => {
  const rows = [], stack = nodes.value.filter(n => !n.parentId).map(node => ({ node, depth: 0 })).reverse()
  while (stack.length) { const row = stack.pop(); rows.push(row); if (!collapsed.value.has(row.node.id)) stack.push(...nodes.value.filter(n => n.parentId === row.node.id).map(node => ({ node, depth: row.depth + 1 })).reverse()) }
  return rows
})
function hasChildren(id) { return nodes.value.some(n => n.parentId === id) }
function parentChoices(node) { return nodes.value.filter(candidate => { let current = candidate; while (current) { if (current.id === node.id) return false; current = nodes.value.find(n => n.id === current.parentId) } return true }) }
function toggle(id) { const next = new Set(collapsed.value); next.has(id) ? next.delete(id) : next.add(id); collapsed.value = next }
function addChild(parent) {
  const child = { id: `internal-${crypto.randomUUID()}`, parentId: parent.id, point: { facilityName: '新增内部点', longitude: parent.point.longitude, latitude: parent.point.latitude }, entrances: [], exits: [], serviceMinutes: 0, serviceAtPoint: false, schemeWindow: {} }
  nodes.value.push(child); collapsed.value.delete(parent.id); editing.value = child.id
}
function moveTop(node, direction) {
  const top = nodes.value.filter(n => !n.parentId), target = top[top.indexOf(node) + direction]
  if (!target) return
  const first = nodes.value.indexOf(node), second = nodes.value.indexOf(target)
  ;[nodes.value[first], nodes.value[second]] = [nodes.value[second], nodes.value[first]]
  fixedTopLevelOrder.value = true
}
function addGate(kind) { editNode.value[kind].push({ facilityName: `${kind === 'entrances' ? '入口' : '出口'}${editNode.value[kind].length + 1}`, longitude: editNode.value.point.longitude, latitude: editNode.value.point.latitude }) }
function remove(node) { nodes.value = nodes.value.filter(n => n.id !== node.id); editing.value = '' }
function save() { try { localStorage.setItem(storageKey(), JSON.stringify(definition())); message.value = '本机草稿已保存' } catch(e) { error.value = `草稿保存失败：${e.message}` } }
function download(withResult) { const data = definition(); if (withResult) data.result = result.value; const url = URL.createObjectURL(new Blob([JSON.stringify(data,null,2)], { type: 'application/json' })); const a = document.createElement('a'); a.href = url; a.download = `多尺度路线-${props.routeId}${withResult ? '-结果' : '-配置'}.json`; a.click(); URL.revokeObjectURL(url) }
async function loadFile(event) { try { const file = event.target.files[0]; if (!file) return; restore(JSON.parse(await file.text())); message.value = '配置已导入，计算前可继续编辑' } catch(e) { error.value = e.message } finally { event.target.value = '' } }
async function plan() {
  error.value = ''; message.value = ''; result.value = null; busy.value = true
  const snapshot = JSON.stringify(definition())
  try {
    const parts = departure.value.split(':').map(Number)
    const response = await fetch('/api/optimize/nested/preview', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nodes: nodes.value, originalPoints: props.points, start: anchors.value.start, end: anchors.value.end, road: road.value, fixedTopLevelOrder: fixedTopLevelOrder.value, departureMinutes: departure.value ? parts[0] * 60 + parts[1] : null, speedKmh: speed.value }) })
    const data = await response.json(); if (!response.ok) throw new Error(data.message || '规划失败')
    if (snapshot !== JSON.stringify(definition())) { message.value = '配置已变更，请重新计算'; return }
    result.value = data
  } catch(e) { error.value = e.message } finally { busy.value = false }
}
const selectedNodes = computed(() => (result.value?.selections || []).filter(s => nodes.value.some(n => n.id === s.nodeId)))
const statusText = computed(() => ({ NO_WINDOWS: '无时间窗', UNVERIFIED: '未提供出发时间，时间窗未验证', CANDIDATE_CHECKED: '已按候选展开路线逐点校验入场时间，未搜索全部时间窗方案', CANDIDATE_CONFLICT: '当前候选存在时间窗冲突，不可直接执行' }[result.value?.timeWindowStatus]))
function nodeName(id) { return nodes.value.find(n => n.id === id)?.point.facilityName || (id === '__route__' ? '整条路线' : id) }
function gateName(p) { return `${p.facilityName || '默认坐标'} (${p.longitude}, ${p.latitude})` }
function time(minutes) { const m = Math.floor(minutes); return `${Math.floor(m / 1440) ? `第${Math.floor(m / 1440) + 1}天 ` : ''}${String(Math.floor(m / 60) % 24).padStart(2,'0')}:${String(m % 60).padStart(2,'0')}` }
function eventName(event) { return { ENTER: '进入', EXIT: '离开', SERVICE: '作业' }[event] }
</script>
<style scoped>
.nested-planning { margin-top: 16px; min-width: 0; }
.nested-toolbar,.nested-anchors { display:flex; flex-wrap:wrap; align-items:center; gap:12px; margin:12px 0; }
.nested-planning input[type=number] { width:110px; }.nested-planning td input { width:70px; }.nested-planning select { max-width:200px; }
.nested-editor { display:flex; flex-wrap:wrap; gap:12px; margin:16px 0; border:1px solid #b9ccdf; border-radius:8px; padding:16px; }
.nested-editor > div,.nested-editor > p { flex-basis:100%; }.nested-gate { display:flex; flex-wrap:wrap; gap:8px; margin:8px 0; }
.nested-note { color:#526678; }.nested-error { color:#b13a29; }.nested-file input { max-width:190px; }
</style>
