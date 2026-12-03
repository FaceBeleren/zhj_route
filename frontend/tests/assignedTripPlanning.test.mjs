import test from 'node:test'
import assert from 'node:assert/strict'
import { buildAssignedTripSavePayload, tripEndpoint } from '../src/assignedTripPlanning.js'

test('保存调整后的趟序、固定起终点以及尚未插入的点', () => {
  const start = tripEndpoint({ facilityId: 1, facilityName: '车场', key: 'parking:1' }, 'START')
  const end = tripEndpoint({ facilityId: 2, facilityName: '处理厂', key: 'disposal:2', unload: true }, 'END')
  const point = { facilityId: 3, role: 'MIDDLE' }
  const via = { facilityId: -1000, role: 'VIA' }
  const leg = (no, points, acceptsInsertions) => ({
    no, points, acceptsInsertions, pointCount: 1, weightKg: 500, distance: 1000, durationMinutes: 20,
    violationCount: 0, segments: points.slice(1).map(() => ({ distance: 1000 / (points.length - 1), durationMinutes: 2 }))
  })
  const pending = { facilityId: 4 }
  const result = buildAssignedTripSavePayload([leg(1, [{ ...end, role: 'START' }, point, end], false),
    leg(2, [start, via, point, end], true)], {
    savedPlan: { id: 9, groupName: '手动测试', rootGroupId: 8, versionNo: 2 },
    options: {}, points: [pending], capacityKg: 1000
  }, [0], [2])
  assert.equal(result.parentGroupId, 9)
  assert.equal(result.rootGroupId, 8)
  assert.equal(result.versionNo, 3)
  assert.equal(result.routes[0].acceptsInsertions, false)
  assert.deepEqual(result.routes.map(route => route.points.map(item => item.facilityId)), [[2, 3, 2], [1, -1000, 3, 2]])
  assert.ok(Math.abs(result.summary.totalMeters - 2000) < 1e-6)
  assert.deepEqual(result.request.pendingPoints, [pending])
  assert.deepEqual(result.summary.disconnectedTrips, [2])
})


import { assignPointsByTripTime, tripTimeRange } from '../src/assignedTripPlanning.js'
const violation = (point, total) => {
  const clock = total % 1440
  const parse = value => { const [h, m] = value.split(':').map(Number); return h * 60 + m }
  const within = (begin, end) => begin <= end ? clock >= begin && clock <= end : clock >= begin || clock <= end
  return Boolean(point.allowTimeBegin && !within(parse(point.allowTimeBegin), parse(point.allowTimeEnd)))
    || Boolean(point.barredTimeBegin && within(parse(point.barredTimeBegin), parse(point.barredTimeEnd)))
}
const trip = (timeBegin, timeEnd, indices = []) => ({ timeBegin, timeEnd, indices })
test('按允许和禁止时段分配，保留手动点，无限制及无法匹配点留待安排', () => {
  const points = [
    { allowTimeBegin: '06:00', allowTimeEnd: '07:00' },
    { allowTimeBegin: '10:00', allowTimeEnd: '11:00' },
    {},
    { allowTimeBegin: '15:00', allowTimeEnd: '16:00' },
    { barredTimeBegin: '05:00', barredTimeEnd: '08:00' },
    { allowTimeBegin: '06:00', allowTimeEnd: '07:00' }
  ]
  const trips = [trip('05:00', '08:00'), { ...trip('09:00', '12:00', [5]), lockedIndices: [5] }]
  const result = assignPointsByTripTime(trips, points, violation)
  assert.deepEqual(result.indices, [[0], [5, 1, 4]])
  assert.deepEqual(result.pending.map(item => item.index), [2, 3])
  assert.deepEqual(trips[0].indices, [])
  assert.equal(assignPointsByTripTime(trips.map((t, i) => ({ ...t, indices: result.indices[i] })), points, violation).assignedCount, 0)
})
test('支持跨午夜，按完整作业时长匹配，并拒绝未填及错误时间', () => {
  const result = assignPointsByTripTime([trip('23:00', '02:00')], [
    { allowTimeBegin: '00:10', allowTimeEnd: '01:00' },
    { allowTimeBegin: '01:55', allowTimeEnd: '02:30', operationDurationMinutes: 10 },
    { allowTimeBegin: '29:00' }
  ], violation)
  assert.deepEqual(result.indices, [[0]])
  assert.deepEqual(result.pending.map(item => item.index), [1, 2])
  assert.throws(() => tripTimeRange(trip('', '10:00')))
  assert.throws(() => tripTimeRange(trip('10:00', '10:00')))
})
test('多趟匹配始终优先最早可收趟次', () => {
  const points = [{ allowTimeBegin: '06:00', allowTimeEnd: '10:00' }, {}]
  assert.deepEqual(assignPointsByTripTime([trip('06:00', '07:00'), trip('08:00', '10:00')], points, violation).indices, [[0], []])
  assert.deepEqual(assignPointsByTripTime([trip('06:00', '07:00', [1]), trip('08:00', '09:00')], points, violation).indices, [[1, 0], []])
})


import { assignPointsByTripLocation } from '../src/assignedTripPlanning.js'
const geo = (longitude, latitude = 36) => ({ longitude, latitude })
test('位置聚类固定已有分组，将剩余点分到附近趟，保留缺坐标点', () => {
  const trips = [trip('06:00', '08:00', [0]), trip('09:00', '11:00', [1])]
  const points = [geo(117), geo(118), geo(117.01), geo(117.99), { longitude: '', latitude: 36 }]
  const result = assignPointsByTripLocation(trips, points, violation)
  assert.deepEqual(result.indices, [[0, 2], [1, 3]])
  assert.deepEqual(result.pending.map(p => p.index), [4])
  assert.deepEqual(trips.map(t => t.indices), [[0], [1]])
  assert.equal(assignPointsByTripLocation(trips.map((t, i) => ({ ...t, indices: result.indices[i] })), points, violation).assignedCount, 0)
})
test('位置分组保留时间约束并避开关闭接收的趟次', () => {
  const trips = [trip('06:00', '08:00', [0]), trip('09:00', '11:00', [1])]
  const points = [geo(117), geo(118), { ...geo(117.01), allowTimeBegin: '09:00', allowTimeEnd: '10:00' },
    { ...geo(117.02), allowTimeBegin: '14:00', allowTimeEnd: '15:00' }]
  assert.deepEqual(assignPointsByTripLocation(trips, points, violation).indices, [[0], [1, 2]])
  trips[1].acceptsInsertions = false
  assert.deepEqual(assignPointsByTripLocation(trips, points, violation).pending.map(p => p.index), [2, 3])
})
test('没有已有点的空趟自动选种子并形成地理分组', () => {
  const points = [geo(117), geo(117.01), geo(118), geo(118.01)]
  const result = assignPointsByTripLocation([trip('', ''), trip('', '')], points, violation)
  assert.deepEqual(result.indices, [[0, 1], [2, 3]])
  assert.equal(result.assignedCount, 4)
  assert.deepEqual(result.pending, [])
})

test('只有允许开始时间的点归最早可收趟，重新分配可校正旧归属且保留锁定', () => {
  const points = [{ allowTimeBegin: '05:00' }]
  const check = (p, minute) => minute % 1440 < 300
  const trips = [trip('04:00', '07:00'), trip('08:00', '11:00', [0])]
  assert.deepEqual(assignPointsByTripTime(trips, points, check).indices, [[0], []])
  trips[1].lockedIndices = [0]
  assert.deepEqual(assignPointsByTripTime(trips, points, check).indices, [[], [0]])
  trips[1].lockedIndices = []
  trips[0].acceptsInsertions = false
  assert.deepEqual(assignPointsByTripTime(trips, points, check).indices, [[], [0]])
})
test('位置分组即使更靠近晚趟也保留最早可收趟次', () => {
  const points = [geo(117), geo(118), { ...geo(118.001), allowTimeBegin: '05:00' }]
  const check = (p, minute) => Boolean(p.allowTimeBegin) && minute % 1440 < 300
  const result = assignPointsByTripLocation([trip('04:00', '07:00', [0]), trip('08:00', '11:00', [1])], points, check)
  assert.deepEqual(result.indices, [[0, 2], [1]])
})

test('趟次左闭右开：7点才允许的点不能进入4至7点趟次', () => {
  const trips = [trip('04:00', '07:00'), trip('08:00', '11:00')]
  const points = [{ ...geo(117), allowTimeBegin: '07:00' }]
  const check = (p, minute) => minute % 1440 < 420
  assert.deepEqual(assignPointsByTripTime(trips, points, check).indices, [[], [0]])
  assert.deepEqual(assignPointsByTripLocation(trips, points, check).indices, [[], [0]])
})
test('允许趟次开始时收运，作业可恰好结束但不能超过结束时间', () => {
  const points = [
    { allowTimeBegin: '04:00', operationDurationMinutes: 1 },
    { allowTimeBegin: '06:50', operationDurationMinutes: 10 },
    { allowTimeBegin: '06:51', operationDurationMinutes: 10 },
    { allowTimeBegin: '07:00', operationDurationMinutes: 0 }
  ]
  const check = (p, minute) => { const [h, m] = p.allowTimeBegin.split(':').map(Number); return minute % 1440 < h * 60 + m }
  const result = assignPointsByTripTime([trip('04:00', '07:00')], points, check)
  assert.deepEqual(result.indices, [[0, 1]])
  assert.deepEqual(result.pending.map(p => p.index), [2, 3])
})
test('跨午夜结束时刻同样不接收新作业', () => {
  const points = [{ allowTimeBegin: '02:00', allowTimeEnd: '03:00' }]
  const result = assignPointsByTripTime([trip('23:00', '02:00')], points, violation)
  assert.deepEqual(result.indices, [[]])
})


import { applyAssignedTripOrderResult } from '../src/assignedTripPlanning.js'
import { singleTripTimeline } from '../src/singleTripTimeWindow.js'
test('调序回写保持趟次配置与归属，使用新道路，更新后续趟次时间并可保存', () => {
  const point = (facilityId, role) => ({ facilityId, role, longitude: 117 + facilityId / 1000, latitude: 36, operationDurationMinutes: 1 })
  const points = [point(1, 'START'), point(2, 'MIDDLE'), point(3, 'MIDDLE'), point(4, 'END')]
  const oldRoad = points.slice(1).map(() => ({ distance: 100, durationMinutes: 2 }))
  const original = [{ id: 10, timeBegin: '04:00', timeEnd: '07:00', acceptsInsertions: false,
    lockedFacilityIds: [2], targetLoadKg: 800, points, segments: oldRoad },
    { id: 20, points: [point(4, 'START'), point(5, 'END')], segments: [{ distance: 20, durationMinutes: 1 }] }]
  const reordered = [points[0], points[2], points[1], points[3]]
  const newRoad = oldRoad.map(segment => ({ ...segment, distance: 200, durationMinutes: 5 }))
  const result = applyAssignedTripOrderResult(original, { routes: [{ points: reordered, roadSegments: newRoad, distance: 600, durationMinutes: 19 }, original[1]] })
  assert.deepEqual(result[0].points.map(p => p.facilityId), [1, 3, 2, 4])
  assert.deepEqual(original[0].points.map(p => p.facilityId), [1, 2, 3, 4])
  assert.equal(result[0].id, 10)
  assert.equal(result[0].acceptsInsertions, false)
  assert.deepEqual(result[0].lockedFacilityIds, [2])
  assert.equal(result[0].timeBegin, '04:00')
  assert.equal(result[0].targetLoadKg, 800)
  const timeline = singleTripTimeline(result[0], {}, 240, () => false, undefined, false)
  const next = singleTripTimeline(result[1], {}, timeline.endMinutes, () => false, undefined, false)
  assert.equal(timeline.endMinutes, 259)
  assert.equal(next.legs[0].points[0].arrivalMinutes, 259)
  const payload = buildAssignedTripSavePayload([{ ...timeline.legs[0], no: 1, weightKg: 0, timeBegin: result[0].timeBegin, lockedFacilityIds: result[0].lockedFacilityIds }], { points: [], options: {}, capacityKg: 1000 }, [], [])
  assert.deepEqual(payload.routes[0].points.map(p => p.facilityId), [1, 3, 2, 4])
  assert.equal(payload.routes[0].roadDistance, 600)
})
test('调序回写拒绝跨趟换点、移动场站、丢失道路或移动固定途经点', () => {
  const p = id => ({ facilityId: id, role: 'MIDDLE', longitude: 117, latitude: 36 })
  const points = [{ ...p(1), role: 'START' }, p(2), { ...p(3), role: 'VIA', weightSource: 'ANCHOR' }, p(4), { ...p(5), role: 'END' }]
  const original = [{ points, segments: Array(4).fill({ distance: 1, durationMinutes: 1 }) }]
  const apply = edited => applyAssignedTripOrderResult(original, { routes: [edited] })
  assert.throws(() => apply({ points: [points[0], p(6), ...points.slice(2)], segments: original[0].segments }), /归属/)
  assert.throws(() => apply({ points: [...points].reverse(), segments: original[0].segments }), /起终点/)
  assert.throws(() => apply({ points, segments: [] }), /道路/)
  assert.throws(() => apply({ points: [points[0], points[2], points[1], points[3], points[4]], segments: original[0].segments }), /锚点/)
})


import { scheduledAssignedTrips } from '../src/assignedTripPlanning.js'
test('实际行程从首趟发车时间连续计算，忽略点位分配时段并保留分配元数据', () => {
  const route = { timeBegin: '06:00', timeEnd: '06:10', points: [{ role: 'START' }, { role: 'MIDDLE', allowTimeBegin: '07:00', allowTimeEnd: '08:00' }, { role: 'END' }],
    segments: [{ distance: 100, durationMinutes: 5 }, { distance: 100, durationMinutes: 10 }] }
  const legs = scheduledAssignedTrips([route, { ...route, timeBegin: '06:10', timeEnd: '06:20' }], 360, violation)
  assert.equal(legs[0].violationCount, 1)
  assert.equal(legs[0].timeBegin, '06:00')
  assert.equal(legs[0].timeEnd, '06:10')
  assert.equal(legs[0].tripTimeViolation, undefined)
  assert.equal(legs[1].points[0].arrivalMinutes, 375)
  const late = scheduledAssignedTrips([route], 400, violation)
  assert.equal(late[0].points[0].arrivalMinutes, 400)
  const midnight = scheduledAssignedTrips([{ ...route, timeBegin: '23:00', timeEnd: '00:10' }, { ...route, timeBegin: '00:10', timeEnd: '02:00' }], 1430, () => false)
  assert.equal(midnight[1].points[0].arrivalMinutes, 1445)
})


test('分配时段04至07与08至11不限制发车和结束，也不导致等待；改时段不改变实际到达和超窗', () => {
  const first = { timeBegin: '04:00', timeEnd: '07:00', points: [{ role: 'START' }, { role: 'MIDDLE', allowTimeBegin: '04:00', allowTimeEnd: '07:00', operationDurationMinutes: 20 }, { role: 'END' }], segments: [{ distance: 100, durationMinutes: 30 }, { distance: 100, durationMinutes: 180 }] }
  const second = { ...first, timeBegin: '08:00', timeEnd: '11:00' }
  const legs = scheduledAssignedTrips([first, second], 220, violation)
  assert.equal(legs[0].points[0].arrivalTime, '03:40')
  assert.equal(legs[0].points[1].arrivalTime, '04:10')
  assert.equal(legs[0].points.at(-1).departureTime, '07:30')
  assert.equal(legs[0].violationCount, 0)
  assert.equal(legs[1].points[0].arrivalTime, '07:30')
  const changed = scheduledAssignedTrips([{ ...first, timeBegin: '09:00', timeEnd: '10:00' }, { ...second, timeBegin: '15:00', timeEnd: '16:00' }], 220, violation)
  assert.deepEqual(changed.map(leg => leg.points.map(p => [p.arrivalTime, p.departureTime, p.timeWindowViolation])), legs.map(leg => leg.points.map(p => [p.arrivalTime, p.departureTime, p.timeWindowViolation])))
  const payload = buildAssignedTripSavePayload(legs, { capacityKg: 1000, points: [] }, [], [])
  assert.equal(payload.routes[0].plannedStartTime, '03:40')
  assert.equal(payload.routes[1].plannedStartTime, '07:30')
  assert.equal(payload.routes[1].timeBegin, '08:00')
})
