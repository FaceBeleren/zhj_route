<template>
  <div class="point-integration">
    <button type="button" class="integration-toggle secondary" :aria-expanded="opened" @click="opened = !opened">
      <span>{{ opened ? '▾' : '▸' }} 点位整合</span><small>{{ opened ? '收起后查看原点位列表' : '可选 · 展开后配置区域与内部点位' }}</small>
    </button>
    <slot v-if="!opened" />
    <div v-else class="integration-body">
      <div class="integration-heading"><div><strong>将点位封装为区域</strong><p>添加内部点，或把岗位已有点关联进来；每个内部点都可以继续整合下级。</p></div><div class="integration-backup-actions"><button type="button" class="secondary" :disabled="locked" @click="save">保存本机整合草稿</button><button type="button" class="secondary" @click="exportBackup">导出整合备份</button></div></div>
      <p class="integration-hint">当前为整合配置预览，尚未参与下方策略计算。原业务点位、载重、频次及现有规划方式保持原样；收起后仍使用原列表。</p>
      <p v-if="message" class="integration-message" role="status">{{ message }}</p>
      <div class="integration-tree">
        <div v-for="row in rows" :key="row.node.id" class="integration-row" :style="{ '--depth': Math.min(row.depth, 8) }">
          <div class="integration-row-main">
            <button type="button" class="tree-expander" :disabled="!children(row.node.id).length" :aria-label="`${expanded.has(row.node.id) ? '收起' : '展开'}${name(row.node)}`" @click="toggle(row.node.id)">{{ children(row.node.id).length ? expanded.has(row.node.id) ? '▾' : '▸' : '·' }}</button>
            <span class="integration-node-info"><strong>{{ name(row.node) }}</strong><span v-if="children(row.node.id).length" class="integration-badge">区域 · {{ children(row.node.id).length }} 个下级</span><span v-else-if="row.node.originalIndex == null" class="integration-badge internal">新增内部点</span><slot v-if="row.node.originalIndex != null" name="point-info" :point="points[row.node.originalIndex]" :index="row.node.originalIndex" /><small v-else>载重与频次跟随所属区域；坐标 {{ location(row.node) }}</small></span>
            <div class="integration-row-actions"><button type="button" class="secondary" :disabled="locked" @click="edit(row.node, 'children')">{{ children(row.node.id).length ? '编辑整合' : '整合内部点' }}</button><button type="button" class="secondary" :disabled="locked" @click="edit(row.node, 'gates')">进出口<span v-if="row.node.entrances.length || row.node.exits.length"> · 已配置</span></button><button v-if="row.node.parentId" type="button" class="secondary" :disabled="locked" @click="detach(row.node)">{{ row.node.originalIndex == null ? '移到顶层' : '取消关联' }}</button><button v-if="row.node.originalIndex == null && !children(row.node.id).length" type="button" class="secondary" :disabled="locked" @click="remove(row.node)">删除</button></div>
          </div>
          <div v-if="editing === row.node.id" class="integration-editor">
            <div class="integration-editor-head"><strong>{{ name(row.node) }} · {{ tab === 'children' ? '内部点位整合' : '入口与出口' }}</strong><button type="button" class="secondary" @click="editing = ''">完成</button></div>
            <template v-if="tab === 'children'">
              <p>封装后在外层作为一个整体；原始业务记录保留。重量和频次沿用原口径，不按进出口重复计量。</p>
              <div class="integration-form"><label>内部点名称<input v-model="newPoint.name" placeholder="如：北部桶组 / 1号桶位" :disabled="locked" /></label><label>经度<input v-model="newPoint.longitude" type="number" step="any" :disabled="locked" /></label><label>纬度<input v-model="newPoint.latitude" type="number" step="any" :disabled="locked" /></label><button type="button" :disabled="locked" @click="add(row.node)">添加内部点</button></div>
              <div class="integration-form"><label>关联岗位已有点<select v-model="linkId" :disabled="locked"><option value="">选择已有点位</option><option v-for="candidate in linkChoices(row.node)" :key="candidate.id" :value="candidate.id">{{ name(candidate) }}{{ candidate.parentId ? '（已有关联，选择后迁入）' : '' }}</option></select></label><button type="button" class="secondary" :disabled="locked || !linkId" @click="link(row.node)">关联到此区域</button></div>
              <small>新增点的经纬度默认取父点坐标，请按实际位置调整；关联已有点会连同其下级一起移动。</small>
            </template>
            <template v-else>
              <p>未配置时，入口和出口都用原点坐标：{{ location(row.node) }}。双向门可同时加入入口与出口。</p>
              <div class="integration-port-columns"><section v-for="kind in ['entrances', 'exits']" :key="kind"><h4>{{ kind === 'entrances' ? '候选入口' : '候选出口' }}</h4><p v-if="!row.node[kind].length" class="muted">默认使用原点坐标</p><div v-for="(gate,i) in row.node[kind]" :key="i" class="integration-port"><label>名称<input v-model="gate.name" :disabled="locked" /></label><label>经度<input v-model="gate.longitude" type="number" step="any" :disabled="locked" /></label><label>纬度<input v-model="gate.latitude" type="number" step="any" :disabled="locked" /></label><button type="button" class="secondary" :disabled="locked" @click="row.node[kind].splice(i,1)">移除</button></div><button type="button" class="secondary" :disabled="locked || row.node[kind].length >= 8" @click="addGate(row.node,kind)">添加{{ kind === 'entrances' ? '入口' : '出口' }}</button></section></div>
            </template>
          </div>
        </div>
      </div>
      <p class="integration-foot">整合草稿仅保存在当前浏览器。收起不会删除草稿，也不会修改原始业务关系。</p>
    </div>
  </div>
</template>
<script setup>
import { computed, reactive, ref, watch } from 'vue'
const props = defineProps({ points: { type: Array, default: () => [] }, routeId: [String, Number], locked: Boolean })
const opened = ref(false), nodes = ref([]), expanded = ref(new Set()), editing = ref(''), tab = ref('children'), linkId = ref(''), message = ref('')
const newPoint = reactive({ name: '', longitude: '', latitude: '' })
const key = () => `point-integration-draft-v1:${props.routeId}`
const signature = computed(() => JSON.stringify(props.points.map(p => [p.sourceFacilityId ?? p.facilityId, p.longitude, p.latitude])))
const point = node => node.originalIndex != null ? props.points[node.originalIndex] || {} : node.point
const name = node => point(node).facilityName || point(node).facilityId || '内部点位'
const location = node => `${point(node).longitude ?? '未设置'}, ${point(node).latitude ?? '未设置'}`
const children = id => nodes.value.filter(n => n.parentId === id)
watch([() => props.routeId, signature], () => {
  opened.value = false; editing.value = ''; expanded.value = new Set(); message.value = ''
  nodes.value = props.points.map((_, index) => ({ id: `original-${index}`, originalIndex: index, parentId: '', entrances: [], exits: [] }))
  try {
    const saved = JSON.parse(localStorage.getItem(key()) || 'null')
    if (!saved) return
    if (saved.signature !== signature.value) { message.value = '原点位已变化，未载入旧整合草稿。'; return }
    validate(saved.nodes); nodes.value = saved.nodes; message.value = '已载入本机整合草稿；展开后可继续编辑。'
  } catch { message.value = '整合草稿无法载入，当前显示原始点位。' }
}, { immediate: true })
function validate(items) {
  if (!Array.isArray(items) || items.length > 1000) throw new Error('整合节点数量无效')
  const byId = new Map(items.map(n => [n.id, n]))
  if (byId.size !== items.length) throw new Error('点位标识重复')
  const originals = new Set()
  for (const n of items) {
    if (!n.id || !Array.isArray(n.entrances) || !Array.isArray(n.exits) || n.entrances.length > 8 || n.exits.length > 8) throw new Error('进出口配置无效')
    if (n.originalIndex != null) {
      if (!Number.isInteger(n.originalIndex) || n.originalIndex < 0 || n.originalIndex >= props.points.length || originals.has(n.originalIndex)) throw new Error('原点位引用无效')
      originals.add(n.originalIndex)
    } else if (!n.point || !n.point.facilityName || !validCoordinate(n.point.longitude,n.point.latitude)) throw new Error('内部点位名称或坐标无效')
    for (const gate of [...n.entrances,...n.exits]) if (!gate.name?.trim() || !validCoordinate(gate.longitude,gate.latitude)) throw new Error('请填写进出口名称与有效坐标')
    const visited = new Set([n.id]); let current = n
    while (current.parentId) { if (visited.has(current.parentId)) throw new Error('不能循环关联点位'); visited.add(current.parentId); current = byId.get(current.parentId); if (!current) throw new Error('上级点位不存在') }
  }
  if (originals.size !== props.points.length) throw new Error('原业务点位必须全部保留')
}
function validCoordinate(x,y) { return x !== '' && x != null && y !== '' && y != null && Number.isFinite(Number(x)) && Number.isFinite(Number(y)) && Math.abs(Number(x)) <= 180 && Math.abs(Number(y)) <= 90 }
const rows = computed(() => {
  const output = [], stack = nodes.value.filter(n => !n.parentId).map(node => ({ node, depth: 0 })).reverse()
  while (stack.length) { const row = stack.pop(); output.push(row); if (expanded.value.has(row.node.id)) stack.push(...children(row.node.id).map(node => ({ node, depth: row.depth + 1 })).reverse()) }
  return output
})
function toggle(id) { const next = new Set(expanded.value); next.has(id) ? next.delete(id) : next.add(id); expanded.value = next }
function reveal(id) { expanded.value = new Set([...expanded.value, id]) }
function edit(node, kind) { editing.value = node.id; tab.value = kind; linkId.value = ''; newPoint.name = ''; newPoint.longitude = point(node).longitude ?? ''; newPoint.latitude = point(node).latitude ?? ''; reveal(node.id) }
function add(parent) {
  if (props.locked) return
  if (!newPoint.name.trim() || !validCoordinate(newPoint.longitude,newPoint.latitude)) { message.value = '请填写内部点名称和有效经纬度。'; return }
  nodes.value.push({ id: `internal-${globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`}`, parentId: parent.id, point: { facilityName: newPoint.name.trim(), longitude: Number(newPoint.longitude), latitude: Number(newPoint.latitude) }, entrances: [], exits: [] })
  reveal(parent.id); newPoint.name = ''; message.value = '已添加内部点，可继续为它整合下级；请保存草稿。'
}
function linkChoices(parent) {
  const ancestors = new Set([parent.id]); let current = parent
  while (current.parentId) { ancestors.add(current.parentId); current = nodes.value.find(n => n.id === current.parentId) }
  return nodes.value.filter(n => n.originalIndex != null && !ancestors.has(n.id) && n.parentId !== parent.id)
}
function link(parent) {
  if (props.locked) return
  const node = linkChoices(parent).find(n => n.id === linkId.value)
  if (!node) return
  node.parentId = parent.id; reveal(parent.id); linkId.value = ''; message.value = '已关联整棵子树，原业务记录和绑定保留；请保存草稿。'
}
function detach(node) { if (props.locked) return; node.parentId = ''; message.value = '已恢复为顶层点，原业务信息保留；请保存草稿。' }
function remove(node) { if (props.locked || node.originalIndex != null || children(node.id).length) return; nodes.value = nodes.value.filter(n => n.id !== node.id); if (editing.value === node.id) editing.value = ''; message.value = '已删除新增内部点；请保存草稿。' }
function addGate(node,kind) { if (props.locked) return; node[kind].push({ name: `${kind === 'entrances' ? '入口' : '出口'}${node[kind].length + 1}`, longitude: point(node).longitude ?? '', latitude: point(node).latitude ?? '' }) }
function exportBackup() {
  try {
    const raw = localStorage.getItem(key())
    if (!raw) throw new Error('尚未保存整合草稿，请先保存后再导出。')
    const saved = JSON.parse(raw)
    const backup = { backupType: 'point-integration', schemaVersion: 1, exportedAt: new Date().toISOString(), origin: location.origin, routeId: props.routeId, storageKey: key(), raw, draft: saved, originalPoints: JSON.parse(JSON.stringify(props.points)), signatureMatchesCurrent: saved.signature === signature.value }
    const stamp = new Date().toLocaleString('sv-SE').replace(/[^0-9]/g, '')
    const filename = `点位整合备份-岗位${String(props.routeId).replace(/[^a-zA-Z0-9_-]/g, '_')}-${stamp}.json`
    const url = URL.createObjectURL(new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json;charset=utf-8' }))
    const link = document.createElement('a'); link.href = url; link.download = filename; link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    message.value = `已导出已保存的整合备份：${filename}。原草稿未改动。`
  } catch (e) { message.value = `备份导出失败：${e.message}` }
}
function save() { try { validate(nodes.value); localStorage.setItem(key(), JSON.stringify({ signature: signature.value, nodes: nodes.value })); message.value = '整合草稿已保存到当前浏览器，尚未参与路线计算。' } catch(e) { message.value = e.message } }
</script>
<style scoped>
.integration-toggle { margin: 0 14px 10px; display:flex; align-items:center; gap:14px; border:1px solid #bcd0e5; background:#f6faff; color:#225a91; padding:8px 12px; }
.integration-toggle small { font-weight:normal; color:#6b7f95; }
.integration-body { margin:0 14px 14px; border:1px solid #d5e1ec; border-radius:8px; overflow:hidden; }
.integration-backup-actions { display:flex; flex-wrap:wrap; gap:8px; }
.integration-heading { display:flex; flex-wrap:wrap; align-items:center; justify-content:space-between; gap:10px; padding:14px 16px; background:#f5f9fd; }
.integration-heading p,.integration-editor p { margin:5px 0; font-size:12px; color:#64748b; }.integration-hint,.integration-foot { margin:0; padding:10px 16px; color:#64748b; font-size:12px; background:#fafcfe; }.integration-message { padding:0 16px; font-size:13px; color:#225a91; }
.integration-tree { max-height:520px; overflow:auto; }.integration-row { border-top:1px solid #e8eef4; padding:8px 12px 8px calc(10px + var(--depth) * 22px); }.integration-row-main { display:flex; align-items:flex-start; gap:8px; }.tree-expander { border:0; padding:3px; width:22px; flex:none; color:#416786; background:transparent; }.tree-expander:disabled { color:#94a3b8; }.integration-node-info { flex:1; min-width:150px; font-size:14px; }.integration-node-info strong { font-weight:500; }.integration-node-info > small { display:block; color:#718096; font-size:12px; margin-top:3px; }.integration-badge { display:inline-block; margin-left:8px; padding:2px 6px; border-radius:4px; font-size:11px; background:#eaf3ff; color:#2563a6; }.integration-badge.internal { background:#eff7f4; color:#26745a; }.integration-row-actions { display:flex; flex-wrap:wrap; justify-content:flex-end; gap:5px; }.integration-row-actions button,.integration-editor button { font-size:12px; padding:5px 9px; }
.integration-editor { margin:10px 0 4px 28px; padding:12px; border:1px solid #cbdced; border-radius:6px; background:#f8fbff; }.integration-editor-head { display:flex; align-items:center; justify-content:space-between; gap:10px; font-size:13px; }.integration-form { display:flex; flex-wrap:wrap; align-items:flex-end; gap:8px; margin:12px 0; }.integration-form label,.integration-port label { display:flex; flex-direction:column; gap:5px; font-size:12px; color:#52667b; }.integration-form input { width:135px; }.integration-form select { max-width:300px; }.integration-form > label:first-child input { width:210px; }.integration-port-columns { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:12px; }.integration-port-columns section { border:1px solid #dce6ef; border-radius:6px; padding:10px; background:white; }.integration-port-columns h4 { font-size:13px; margin:0 0 8px; }.integration-port { display:flex; flex-wrap:wrap; align-items:flex-end; gap:6px; margin:10px 0; }.integration-port input { width:115px; }.integration-editor > small { font-size:12px; color:#718096; }
@media(max-width:900px) { .integration-port-columns { grid-template-columns:1fr; }.integration-row-main { flex-wrap:wrap; }.integration-row-actions { width:100%; justify-content:flex-start; margin-left:30px; }.integration-toggle { flex-wrap:wrap; gap:4px; }.integration-editor { margin-left:0; } }
</style>
