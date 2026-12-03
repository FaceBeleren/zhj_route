import test from 'node:test'
import assert from 'node:assert/strict'
import { createAssignedTripEditorRoad, assignedTripEditorSchedules } from '../src/assignedTripEditor.js'
import { scheduledAssignedTrips, buildAssignedTripSavePayload, applyAssignedTripOrderResult } from '../src/assignedTripPlanning.js'
import { buildManualComparison, createManualDraft, moveManualPoint } from '../src/manualRouteTest.js'

const point = (facilityId, role, operationDurationMinutes = 0, extra = {}) => ({ facilityId, role, operationDurationMinutes,
  longitude: facilityId, latitude: 30, estimatedWeightKg: 100, ...extra })
const segment = (a, b, durationMinutes) => ({ distance: 100, durationMinutes, pathSource: 'OD_CACHE', path: [a, b] })
const violation = (point, time) => Boolean(point.allowTimeEnd && time > 510)
function fixture() {
  const first = [point(1, 'START'), point(2, 'MIDDLE', 38), point(3, 'END')]
  const second = [point(3, 'START'), point(4, 'MIDDLE', 14, { allowTimeEnd: '08:30' }), point(5, 'MIDDLE', 4), point(3, 'END')]
  return [{ id: 1, points: first, segments: [segment(first[0], first[1], 30), segment(first[1], first[2], 30)] },
    { id: 2, points: second, segments: [segment(second[0], second[1], 52), segment(second[1], second[2], 3), segment(second[2], second[3], 20)] }]
}

test('分组页和调整窗口计时一致，07:38接续及08:30到达原样保留，不重新请求原趟道路', async () => {
  const rows = fixture()
  const legs = scheduledAssignedTrips(rows, 360, violation)
  const payload = buildAssignedTripSavePayload(legs, { capacityKg: 1000, points: [] }, [], [])
  payload.routes.forEach(route => { route.durationMinutes = 999 })
  const original = createManualDraft({ routes: payload.routes })
  let calls = 0
  const resolveRoad = createAssignedTripEditorRoad(rows, async () => { calls++; throw new Error('不应重算原路段') })
  const buildSchedules = result => assignedTripEditorSchedules(result, 360, violation)
  const comparison = await buildManualComparison({ original, draft: createManualDraft({ routes: payload.routes }),
    options: { plannedStartTime: '06:00' }, resolveRoad, buildSchedules, isViolation: violation })
  for (const side of ['generated', 'manual']) {
    const points = comparison.scenarios[0][side].result.routes[1].points
    assert.equal(points[0].comparisonArrivalTime, '07:38')
    assert.equal(points[1].comparisonArrivalTime, '08:30')
    assert.equal(points[1].comparisonDepartureTime, '08:44')
    assert.equal(points[1].timeWindowViolation, false)
  }
  assert.equal(calls, 0)
  assert.equal(buildSchedules({ routes: payload.routes }).get(2).startTime, legs[1].points[0].arrivalTime)
})

test('第二趟调序只查新增有向路段，第一趟和第二趟开始时间不变，回写后显示一致', async () => {
  const rows = fixture(), legs = scheduledAssignedTrips(rows, 360, violation)
  const payload = buildAssignedTripSavePayload(legs, { capacityKg: 1000, points: [] }, [], [])
  const original = createManualDraft({ routes: payload.routes }), draft = createManualDraft({ routes: payload.routes })
  assert.equal(moveManualPoint(draft, 1, 1, 1), true)
  const calls = []
  const resolveRoad = createAssignedTripEditorRoad(rows, async points => {
    calls.push(points.map(p => p.facilityId)); return { segments: [segment(points[0], points[1], 10)] }
  })
  const comparison = await buildManualComparison({ original, draft, options: { plannedStartTime: '06:00' }, resolveRoad,
    buildSchedules: result => assignedTripEditorSchedules(result, 360, violation), isViolation: violation })
  assert.equal(comparison.scenarios[0].manual.result.routes[1].points[0].comparisonArrivalTime, '07:38')
  assert.deepEqual(calls, [[3, 5], [5, 4], [4, 3]])
  const applied = applyAssignedTripOrderResult(rows, comparison.scenarios[0].manual.result)
  const scheduled = scheduledAssignedTrips(applied, 360, violation)
  assert.equal(scheduled[1].points[0].arrivalTime, '07:38')
  assert.equal(scheduled[1].points[1].arrivalTime, comparison.scenarios[0].manual.result.routes[1].points[1].comparisonArrivalTime)
})

test('新增路段失效或取消时不回退直线，也不修改原方案', async () => {
  const rows = fixture(), original = structuredClone(rows)
  const road = createAssignedTripEditorRoad(rows, async () => ({ segments: [] }))
  await assert.rejects(road([rows[1].points[2], rows[1].points[1]], {}), /新增路段/)
  const controller = new AbortController(); controller.abort()
  await assert.rejects(road(rows[0].points, {}, controller.signal), { name: 'AbortError' })
  assert.deepEqual(rows, original)
})


test('选点自动调整即使返回07:44的重算道路，左右对比仍保留原方案07:38出发', async () => {
  const { adjustSelectedOnce } = await import('../src/selectedPointAdjustment.js')
  const rows = fixture(), legs = scheduledAssignedTrips(rows, 360, violation)
  const payload = buildAssignedTripSavePayload(legs, { capacityKg: 1000, points: [] }, [], [])
  const draft = createManualDraft({ routes: payload.routes })
  const original = structuredClone(draft), calls = []
  const resolveRoad = createAssignedTripEditorRoad(rows, async points => {
    calls.push(points.map(p => p.facilityId)); return { segments: [segment(points[0], points[1], 10)] }
  })
  const result = await adjustSelectedOnce({ draft, selectedTokens: [draft.routes[1].points[2].manualToken], options: { plannedStartTime: '06:00' },
    resolveSelection: async routes => {
      const changed = structuredClone(routes)
      const [selected] = changed[1].points.splice(2, 1); changed[1].points.splice(1, 0, selected)
      changed[1].points.forEach((point, index) => { point.order = point.orderNum = index + 1 })
      // This is the previously missed path: the response re-times every trip,
      // adding 3 minutes to both edges of trip 1 (07:38 becomes 07:44).
      const roads = route => ({ points: route.points, segments: route.points.slice(1).map((point, index) =>
        segment(route.points[index], point, Number(route.roadSegments[index].durationMinutes) + 3)) })
      return { routes: changed, originalRoads: routes.map(roads), adjustedRoads: changed.map(roads) }
    }, resolveRoad, buildSchedules: result => assignedTripEditorSchedules(result, 360, violation), isViolation: violation })
  const comparison = result.comparison.scenarios[0]
  assert.equal(comparison.generated.result.routes[1].points[0].comparisonArrivalTime, '07:38')
  assert.equal(comparison.manual.result.routes[1].points[0].comparisonArrivalTime, '07:38')
  assert.equal(comparison.generated.result.routes[1].points[1].comparisonArrivalTime, '08:30')
  assert.equal(comparison.generated.result.routes[1].points[1].timeWindowViolation, false)
  assert.deepEqual(comparison.generated.result.routes[0].segments.map(s => s.durationMinutes), [30, 30])
  assert.deepEqual(comparison.manual.result.routes[0].segments.map(s => s.durationMinutes), [30, 30])
  assert.deepEqual(calls, [[3, 5], [5, 4], [4, 3]])
  assert.deepEqual(draft, original)
  const applied = applyAssignedTripOrderResult(rows, comparison.manual.result)
  assert.equal(scheduledAssignedTrips(applied, 360, violation)[1].points[0].arrivalTime, '07:38')
})
