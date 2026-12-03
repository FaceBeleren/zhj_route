import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'vite'
import { fileURLToPath } from 'node:url'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'

test('应用后继续编辑能直接恢复结果和待插入队列，显示应用返回入口且不重跑分组', async () => {
  globalThis.window = { sessionStorage: { getItem: () => null } }
  const server = await createServer({ root: fileURLToPath(new URL('../', import.meta.url)), server: { middlewareMode: true }, appType: 'custom' })
  try {
    const { default: Component } = await server.ssrLoadModule('/src/components/AssignedTripPlanning.vue')
    const start = { facilityId: 1, facilityName: '车场', role: 'START', longitude: 118, latitude: 36, operationDurationMinutes: 0 }
    const end = { ...start, facilityId: 3, facilityName: '处置场', role: 'END' }
    const point = { ...start, facilityId: 2, facilityName: '已确认收运点', role: 'MIDDLE', estimatedWeightKg: 100 }
    const pending = { ...point, facilityId: 4, facilityName: '仍待插入点' }
    const points = [start, point, end]
    const segments = points.slice(1).map((p, i) => ({ distance: 100, durationMinutes: 10, pathSource: 'OD_CACHE', path: [points[i], p] }))
    const context = { originRouteName: '测试岗位', capacityKg: 1000, startMinutes: 360, options: { plannedStartTime: '06:00' },
      points: [point, pending], initialSourcePoints: [point, pending], returnToAssignment: true, resumedResult: true,
      initialQueue: [1], initialRemainingSelection: [1], anchors: [], isViolation: () => false,
      initialRoutes: [{ id: 9, points, segments, timeBegin: '08:00', timeEnd: '09:00' }],
      initialTrips: [{ id: 9, indices: [0], lockedIndices: [0], waypoints: [] }],
      schemes: [{ id: 'scheme', name: '原方案', indices: [0, 1] }] }
    const html = await renderToString(createSSRApp(Component, { context }))
    assert.ok(html.includes('应用结果并返回'))
    assert.ok(html.includes('已确认收运点'))
    assert.ok(html.includes('仍待插入点'))
    assert.ok(html.includes('插入下一个点'))
    assert.ok(html.includes('06:00'))
    assert.ok(!html.includes('生成各趟路线'))
  } finally {
    await server.close()
    delete globalThis.window
  }
})
