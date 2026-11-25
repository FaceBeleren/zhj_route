import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { createSSRApp } from 'vue'
import { renderToString } from '@vue/server-renderer'

test('分组预览显示地图和目标，不绘制路线并排除无效坐标', async () => {
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom' })
  try {
    const { default: component } = await server.ssrLoadModule('/src/components/TripGroupingPlot.vue')
    const points = [
      { facilityId: 1, facilityName: '北侧点', longitude: 117, latitude: 36, estimatedWeightKg: 400 },
      { facilityId: 2, facilityName: '南侧点', longitude: 117.1, latitude: 35.9, estimatedWeightKg: 1200 },
      { facilityId: 3, facilityName: '缺坐标点', longitude: '', latitude: 36, estimatedWeightKg: null }
    ]
    const html = await renderToString(createSSRApp(component, {
      points, trips: [{ id: 1, indices: [0], lockedIndices: [0] }, { id: 2, indices: [1], lockedIndices: [] }],
      capacityKg: 1000, targetRate: 100, mode: 'FRONT', moves: [{ outgoing: [1], incoming: [] }]
    }))
    assert.ok(html.includes('点位分组地图'))
    assert.ok(html.includes('目标 1000.0 kg'))
    assert.ok(html.includes('目标 600.0 kg'))
    assert.ok(html.includes('超过额定载重'))
    assert.ok(html.includes('1 个点缺少有效坐标'))
    assert.ok(html.includes('待分配 1 点'))
    assert.ok(!html.includes('<polyline'))
    assert.ok(html.includes('#e11d48'))
    assert.ok(html.includes('#111827'))
    assert.ok(!html.includes('缺坐标点'))
  } finally { await server.close() }
})


test('生成结果提供单趟入口，现有调序页可直接打开指定趟并全选', async () => {
  const server = await createServer({ root: fileURLToPath(new URL('..', import.meta.url)), server: { middlewareMode: true }, appType: 'custom' })
  try {
    const { default: component } = await server.ssrLoadModule('/src/components/AssignedTripPlanning.vue')
    const point = (facilityId, role) => ({ facilityId, facilityName: `点${facilityId}`, role, longitude: 117 + facilityId / 1000, latitude: 36, operationDurationMinutes: 1 })
    const routes = [1, 2].map((id, index) => ({ id, routeNo: id, tripNo: id,
      points: [point(index * 4, 'START'), point(index * 4 + 1, 'MIDDLE'), point(index * 4 + 2, 'MIDDLE'), point(index * 4 + 3, 'END')],
      segments: Array.from({ length: 3 }, () => ({ distance: 100, durationMinutes: 2 })) }))
    const html = await renderToString(createSSRApp(component, { context: { initialRoutes: routes, savedPlan: { id: 1 }, points: [], startMinutes: 240, capacityKg: 1000, options: {}, isViolation: () => false } }))
    assert.ok(html.includes('单独查看'))
    assert.ok(html.includes('调整点位顺序'))
    assert.ok(html.includes('全量调序'))
    assert.ok(html.includes('2-opt／全排列'))
    const { default: editor } = await server.ssrLoadModule('/src/components/ManualRouteTest.vue')
    const editHtml = await renderToString(createSSRApp(editor, { result: { routes }, options: {}, initialRouteNo: 2,
      initialAdjustmentMode: 'selected', initialSelectAll: true, title: '趟次分组方案' }))
    assert.ok(editHtml.includes('已选2点'))
    assert.ok(editHtml.includes('点5、点6'))
    assert.ok(!editHtml.includes('点1、点2'))
  } finally { await server.close() }
})
