import test from 'node:test'
import assert from 'node:assert/strict'
import { repairAssignedTripOrder } from '../src/assignedTripTimeRepair.js'
import { applyAssignedTripOrderResult, buildAssignedTripSavePayload } from '../src/assignedTripPlanning.js'

const segment = (distance = 100, durationMinutes = 5) => ({ distance, durationMinutes, pathSource: 'OD_CACHE', path: [{ longitude: 1, latitude: 1 }, { longitude: 2, latitude: 2 }] })
const point = (facilityId, extra = {}) => ({ facilityId, facilityName: String(facilityId), longitude: facilityId, latitude: 30, role: 'MIDDLE', estimatedWeightKg: 100, ...extra })
const violation = (p, time) => {
  const parse = value => value.split(':').map(Number).reduce((a, b) => a * 60 + b)
  const clock = ((time % 1440) + 1440) % 1440
  return Boolean(p.allowTimeBegin && clock < parse(p.allowTimeBegin)) || Boolean(p.allowTimeEnd && clock > parse(p.allowTimeEnd))
}
const route = (points, extra = {}) => ({ id: 1, timeBegin: '06:00', timeEnd: '10:00', acceptsInsertions: false, lockedFacilityIds: [2],
  points: [point(1, { role: 'START' }), ...points, point(9, { role: 'END' })], segments: Array.from({ length: points.length + 1 }, () => segment()), ...extra })
const config = routes => ({ routes, startMinutes: 360, isViolation: violation, resolveRoad: async () => ({ segments: [segment(120)] }) })

test('保留准入时间与趟次，锁定本趟的点可后移，采用更长但消除冲突的道路顺序并可保存', async () => {
  const original = [route([point(2, { allowTimeBegin: '07:00', allowTimeEnd: '09:00' }), point(3, { operationDurationMinutes: 60 })])]
  const copy = structuredClone(original)
  const result = await repairAssignedTripOrder(config(original))
  assert.equal(result.before.conflicts, 1)
  assert.equal(result.after.conflicts, 0)
  assert.equal(result.improved, true)
  assert.deepEqual(result.routes[0].points.map(p => p.facilityId), [1, 3, 2, 9])
  assert.equal(result.routes[0].points[2].allowTimeBegin, '07:00')
  assert.deepEqual(result.routes[0].lockedFacilityIds, [2])
  assert.equal(result.routes[0].acceptsInsertions, false)
  assert.ok(result.after.distance > result.before.distance)
  assert.deepEqual(original, copy)
  const applied = applyAssignedTripOrderResult(original, { routes: result.routes })
  assert.deepEqual(applied[0].points.map(p => p.facilityId), [1, 3, 2, 9])
  const payload = buildAssignedTripSavePayload(result.afterLegs, { capacityKg: 1000, points: [] }, [], [])
  assert.deepEqual(payload.routes[0].points.map(p => p.facilityId), [1, 3, 2, 9])
  assert.equal(payload.summary.timeWindowConflictCount, 0)
})

test('必须联算后续趟次，不能用后续更多冲突换取当前趟消除冲突', async () => {
  const first = route([point(2, { allowTimeBegin: '07:00', allowTimeEnd: '09:00' }), point(3, { operationDurationMinutes: 60 })])
  const second = route([point(4, { allowTimeBegin: '07:20', allowTimeEnd: '07:25' }), point(5, { allowTimeBegin: '07:20', allowTimeEnd: '07:30' })], { id: 2, timeBegin: '07:00' })
  const result = await repairAssignedTripOrder({ ...config([first, second]), resolveRoad: async () => ({ segments: [segment(200, 10)] }) })
  assert.equal(result.before.conflicts, 1)
  assert.deepEqual(result.routes[0].points.map(p => p.facilityId), [1, 2, 3, 9])
  assert.ok(result.after.conflicts <= result.before.conflicts)
})

test('不跨固定途经锚点，不跨趟移动，未找到解保留原顺序', async () => {
  const original = [route([point(2, { allowTimeBegin: '07:00' }), point(-1, { role: 'VIA', weightSource: 'ANCHOR' }), point(3, { operationDurationMinutes: 60 })])]
  const result = await repairAssignedTripOrder(config(original))
  assert.equal(result.improved, false)
  assert.equal(result.evaluations, 0)
  assert.deepEqual(result.routes, original)
})

test('道路缺失或直线降级失败，不返回伪造的可行点序', async () => {
  const rows = [route([point(2, { allowTimeBegin: '07:00' }), point(3)])]
  await assert.rejects(repairAssignedTripOrder({ ...config(rows), resolveRoad: async () => ({ segments: [{ ...segment(), pathSource: 'DIRECT' }] }) }), /直线降级/)
  await assert.rejects(repairAssignedTripOrder(config([{ ...rows[0], segments: [] }])), /完整的道路/)
})

test('取消请求不修改原方案，候选调用复用有向道路缓存，搜索上限明确报告', async () => {
  const rows = [route([point(2, { allowTimeBegin: '07:00' }), point(3)])]
  const original = structuredClone(rows)
  const controller = new AbortController()
  await assert.rejects(repairAssignedTripOrder({ ...config(rows), signal: controller.signal, resolveRoad: async () => {
    controller.abort(); return { segments: [segment()] }
  } }), { name: 'AbortError' })
  assert.deepEqual(rows, original)
  const keys = []
  const result = await repairAssignedTripOrder({ ...config(rows), resolveRoad: async points => {
    keys.push(points.map(p => p.facilityId).join(',')); return { segments: [segment()] }
  } })
  assert.equal(keys.length, new Set(keys).size)
  assert.ok(result.evaluations > 0)
  const limited = await repairAssignedTripOrder({ ...config(rows), maxEvaluations: 0 })
  assert.equal(limited.limited, true)
  assert.equal(limited.improved, false)
})

test('已有合法点序不为缩短里程而额外调序', async () => {
  const rows = [route([point(2), point(3)])]
  const result = await repairAssignedTripOrder({ ...config(rows), resolveRoad: async () => { throw new Error('不应请求道路') } })
  assert.equal(result.evaluations, 0)
  assert.equal(result.improved, false)
  assert.deepEqual(result.routes, rows)
})


test('准入窗只看到达：08:52到达09:06离开不超窗，仍计作业耗时和后续到达', async () => {
  const rows = [route([point(2, { allowTimeBegin: '08:00', allowTimeEnd: '09:00', operationDurationMinutes: 14 }), point(3, { allowTimeEnd: '09:10' })],
    { timeBegin: '08:47', timeEnd: '10:00' })]
  const result = await repairAssignedTripOrder({ ...config(rows), startMinutes: 527, maxEvaluations: 0 })
  const points = result.beforeLegs[0].points
  assert.equal(points[1].arrivalTime, '08:52')
  assert.equal(points[1].departureTime, '09:06')
  assert.equal(points[1].timeWindowViolation, false)
  assert.equal(points[2].arrivalTime, '09:11')
  assert.equal(points[2].timeWindowViolation, true)
  assert.equal(result.before.conflicts, 1)
  assert.equal(result.before.severity, 1)
})

test('只有离开越过准入窗不触发调序，但整趟作业超时仍单独提示', async () => {
  const rows = [route([point(2, { allowTimeBegin: '08:00', allowTimeEnd: '09:00', operationDurationMinutes: 14 })],
    { timeBegin: '08:47', timeEnd: '10:00' })]
  const result = await repairAssignedTripOrder({ ...config(rows), startMinutes: 527, resolveRoad: async () => { throw new Error('不应调序') } })
  assert.equal(result.before.conflicts, 0)
  assert.equal(result.evaluations, 0)
  assert.equal(result.improved, false)
  const late = await repairAssignedTripOrder({ ...config([{ ...rows[0], timeEnd: '09:00' }]), startMinutes: 527 })
  assert.equal(late.before.conflicts, 0)
  assert.equal(late.before.tripConflicts, 1)
})
