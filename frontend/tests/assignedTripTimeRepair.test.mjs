import test from 'node:test'
import assert from 'node:assert/strict'
import { assignedRepairMoves, assignedTripRepairSignature, assignedTripRepairStates, repairAssignedTripOrder } from '../src/assignedTripTimeRepair.js'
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

test('只有离开越过准入窗不触发调序，整趟结束超过分配时段也不算冲突', async () => {
  const rows = [route([point(2, { allowTimeBegin: '08:00', allowTimeEnd: '09:00', operationDurationMinutes: 14 })],
    { timeBegin: '08:47', timeEnd: '10:00' })]
  const result = await repairAssignedTripOrder({ ...config(rows), startMinutes: 527, resolveRoad: async () => { throw new Error('不应调序') } })
  assert.equal(result.before.conflicts, 0)
  assert.equal(result.evaluations, 0)
  assert.equal(result.improved, false)
  const late = await repairAssignedTripOrder({ ...config([{ ...rows[0], timeEnd: '09:00' }]), startMinutes: 527 })
  assert.equal(late.before.conflicts, 0)
  assert.equal(late.before.conflicts, 0)
  assert.equal(late.evaluations, 0)
})


test('相邻四个同窗点一次整组后移，内部顺序和逐点作业时长保留，首个有效候选立即采用', async () => {
  const block = [2, 3, 4, 5].map(id => point(id, { allowTimeBegin: '05:00', allowTimeEnd: '07:00', operationDurationMinutes: 2 }))
  const normals = [10, 11, 12, 13, 14, 15].map(id => point(id, { operationDurationMinutes: 10 }))
  const rows = [route([...block, ...normals], { timeBegin: '04:00', timeEnd: '08:00' })]
  const original = structuredClone(rows), progress = []
  const result = await repairAssignedTripOrder({ ...config(rows), startMinutes: 240,
    resolveRoad: async () => ({ segments: [segment()] }), onProgress: value => progress.push(value) })
  assert.equal(result.before.conflicts, 4)
  assert.equal(result.after.conflicts, 0)
  assert.equal(result.blockMoves, 1)
  assert.equal(result.accepted, 1)
  assert.equal(result.evaluations, 1)
  assert.equal(progress[0].accepted, 1)
  assert.equal(result.moves[0].count, 4)
  const ids = result.routes[0].points.map(p => p.facilityId)
  const first = ids.indexOf(2)
  assert.ok(first > 1)
  assert.deepEqual(ids.slice(first, first + 4), [2, 3, 4, 5])
  assert.ok(result.afterLegs[0].points.filter(p => [2, 3, 4, 5].includes(p.facilityId)).every(p => !p.timeWindowViolation && p.departureMinutes - p.arrivalMinutes === 2))
  assert.deepEqual(rows, original)
  assert.deepEqual(result.routes[0].lockedFacilityIds, [2])
})

test('整组无效时回退逐点调整，不强制相同时间窗永远打包', async () => {
  const row = route([point(2, { allowTimeBegin: '06:00', allowTimeEnd: '06:30' }), point(3, { allowTimeBegin: '06:00', allowTimeEnd: '06:30' }), point(4)])
  row.segments[1] = segment(400, 40)
  const sizes = []
  const result = await repairAssignedTripOrder({ ...config([row]), resolveRoad: async () => ({ segments: [segment()] }), onProgress: value => sizes.push(value.candidateSize) })
  assert.equal(sizes[0], 2)
  assert.ok(sizes.includes(1))
  assert.equal(result.after.conflicts, 0)
  assert.equal(result.blockMoves, 0)
  assert.equal(result.moves[0].count, 1)
})

test('临时组只识别连续同窗且有冲突的收运点，不越固定途经点，不合并不同禁止时段', () => {
  const time = { allowTimeBegin: '07:00', allowTimeEnd: '09:00' }
  const points = [point(1, { role: 'START' }), point(2, time), point(3, { ...time, allowTimeBegin: '07:00:00' }),
    point(-1, { role: 'VIA', weightSource: 'ANCHOR' }), point(4, time), point(5, { ...time, barredTimeBegin: '08:00', barredTimeEnd: '08:10' }), point(9, { role: 'END' })]
  const row = { points, segments: points.slice(1).map(() => segment()) }
  const leg = { points: points.map((p, i) => ({ ...p, arrivalMinutes: 360 + i * 5, timeWindowViolation: p.role === 'MIDDLE' })) }
  const moves = [...assignedRepairMoves(row, leg, violation)]
  assert.ok(!moves.some(move => move.count > 2))
  assert.ok(!moves.some(move => move.count > 1 && move.from >= 4))
  // The first group has no alternative slot before the fixed VIA, so it cannot cross it.
  assert.ok(moves.every(move => move.points[3].facilityId === -1))
  assert.ok(moves.every(move => move.points.slice(1, 3).every(p => [2, 3].includes(p.facilityId))))
})

test('整组转移也受取消和候选上限限制，不改原路线或返回未校验的候选', async () => {
  const rows = [route([point(2, { allowTimeBegin: '07:00' }), point(3, { allowTimeBegin: '07:00' }), point(4, { operationDurationMinutes: 60 })])]
  const original = structuredClone(rows), controller = new AbortController()
  await assert.rejects(repairAssignedTripOrder({ ...config(rows), signal: controller.signal, resolveRoad: async () => {
    controller.abort(); return { segments: [segment()] }
  } }), { name: 'AbortError' })
  assert.deepEqual(rows, original)
  const limited = await repairAssignedTripOrder({ ...config(rows), maxEvaluations: 0 })
  assert.equal(limited.limited, true)
  assert.equal(limited.blockMoves, 0)
  assert.deepEqual(limited.routes, original)
})


test('后面趟次的同窗组优先于前趟正常点，一次点击连续修正两个临时组', async () => {
  const first = route([point(40), point(41), point(42)], { timeBegin: '04:00', timeEnd: '05:00' })
  const time = { allowTimeBegin: '05:00', allowTimeEnd: '07:00', operationDurationMinutes: 1 }
  const second = route([point(2, time), point(3, time), point(10, { operationDurationMinutes: 60 }), point(11, { operationDurationMinutes: 60 })], { id: 2, timeBegin: '04:20', timeEnd: '08:00' })
  const thirdTime = { allowTimeBegin: '08:00', allowTimeEnd: '10:00', operationDurationMinutes: 1 }
  const third = route([point(4, thirdTime), point(5, thirdTime), point(12, { operationDurationMinutes: 30 }), point(13, { operationDurationMinutes: 30 })], { id: 3, timeBegin: '07:00', timeEnd: '11:00' })
  const progress = []
  const result = await repairAssignedTripOrder({ ...config([first, second, third]), startMinutes: 240,
    resolveRoad: async () => ({ segments: [segment()] }), onProgress: value => progress.push(value) })
  assert.equal(progress[0].candidateSize, 2)
  assert.ok(result.blockMoves >= 2)
  assert.equal(result.after.conflicts, 0)
  assert.deepEqual(result.routes[0], first)
  assert.deepEqual(result.moves.slice(0, 2).map(move => move.tripIndex), [1, 2])
})

test('迟到的相邻同窗组也能整体前移，各子点时间窗仍分别校验', async () => {
  const time = { allowTimeBegin: '06:00', allowTimeEnd: '06:25', operationDurationMinutes: 2 }
  const rows = [route([point(10, { operationDurationMinutes: 30 }), point(2, time), point(3, time)])]
  const result = await repairAssignedTripOrder({ ...config(rows), resolveRoad: async () => ({ segments: [segment()] }) })
  assert.equal(result.before.conflicts, 2)
  assert.equal(result.after.conflicts, 0)
  assert.equal(result.blockMoves, 1)
  assert.deepEqual(result.routes[0].points.map(p => p.facilityId), [1, 2, 3, 10, 9])
})


test('逐趟修正只评估当前趟，不因后趟新增冲突拒绝当前趟改善，也不调后趟顺序', async () => {
  const first = route([point(2, { allowTimeBegin: '07:00', allowTimeEnd: '09:00' }), point(3, { operationDurationMinutes: 60 })])
  const second = route([point(4, { allowTimeBegin: '07:20', allowTimeEnd: '07:25' }), point(5, { allowTimeBegin: '07:20', allowTimeEnd: '07:30' })], { id: 2 })
  const result = await repairAssignedTripOrder({ ...config([first, second]), tripIndex: 0, resolveRoad: async () => ({ segments: [segment(200, 10)] }) })
  assert.equal(result.tripIndex, 0)
  assert.equal(result.beforeLegs.length, 1)
  assert.equal(result.afterLegs.length, 1)
  assert.equal(result.before.conflicts, 1)
  assert.equal(result.after.conflicts, 0)
  assert.deepEqual(result.routes[0].points.map(p => p.facilityId), [1, 3, 2, 9])
  assert.deepEqual(result.routes[1], second)
  assert.ok(result.moves.every(move => move.tripIndex === 0))
})

test('前趟有冲突且未确认时阻止下一趟，预览不算确认；无冲突前趟自动放行', async () => {
  const first = route([point(2, { allowTimeBegin: '07:00' }), point(3, { operationDurationMinutes: 60 })])
  const second = route([point(4)], { id: 2 })
  const rows = [first, second]
  assert.equal(assignedTripRepairStates(rows, 360, violation)[1].canRepair, false)
  await assert.rejects(repairAssignedTripOrder({ ...config(rows), tripIndex: 1 }), /先修正并确认第1趟/)
  await repairAssignedTripOrder({ ...config(rows), tripIndex: 0 })
  assert.equal(assignedTripRepairStates(rows, 360, violation)[1].canRepair, false)
  const clean = [route([point(2)]), second]
  assert.equal(assignedTripRepairStates(clean, 360, violation)[1].canRepair, true)
  const result = await repairAssignedTripOrder({ ...config(clean), tripIndex: 1 })
  assert.equal(result.tripIndex, 1)
})

test('本趟确认后接续其结束时间修下一趟，保存重开保留确认，前趟时间变化使后续确认失效', async () => {
  const rows = [route([point(2, { allowTimeBegin: '07:00' }), point(3, { operationDurationMinutes: 60 })]), route([point(4, { allowTimeBegin: '08:00' })], { id: 2 })]
  // Explicit confirmation may acknowledge residual conflicts; it does not erase them.
  rows[0].timeWindowRepairConfirmation = assignedTripRepairSignature(rows, 360, 0)
  const states = assignedTripRepairStates(rows, 360, violation)
  assert.equal(states[0].confirmed, true)
  assert.equal(states[0].conflicts, 1)
  assert.equal(states[1].canRepair, true)
  const result = await repairAssignedTripOrder({ ...config(rows), tripIndex: 1, maxEvaluations: 0 })
  assert.equal(result.beforeLegs[1].points[0].arrivalTime, result.beforeLegs[0].points.at(-1).departureTime)
  const { scheduledAssignedTrips } = await import('../src/assignedTripPlanning.js')
  const legs = scheduledAssignedTrips(rows, 360, violation)
  const payload = buildAssignedTripSavePayload(legs, { capacityKg: 1000, points: [] }, [], [])
  assert.equal(payload.routes[0].timeWindowRepairConfirmation, rows[0].timeWindowRepairConfirmation)
  const reloaded = payload.routes.map((route, index) => ({ ...route, id: index + 100, segments: route.roadSegments }))
  assert.equal(assignedTripRepairStates(reloaded, 360, violation)[0].confirmed, true)
  assert.equal(assignedTripRepairStates(reloaded, 360, violation)[1].canRepair, true)
  reloaded[1].timeWindowRepairConfirmation = assignedTripRepairSignature(reloaded, 360, 1)
  reloaded[0].segments[0].durationMinutes += 2
  assert.equal(assignedTripRepairStates(reloaded, 360, violation)[0].confirmed, false)
  assert.equal(assignedTripRepairStates(reloaded, 360, violation)[1].confirmed, false)
  assert.equal(assignedTripRepairStates(reloaded, 360, violation)[1].canRepair, false)
  assert.equal(assignedTripRepairStates(rows, 350, violation)[0].confirmed, false)
})

test('修正后趟只调整该趟，已确认前趟保留；无效趟号被拒绝', async () => {
  const first = route([point(40)])
  const second = route([point(2, { allowTimeBegin: '07:00' }), point(3, { operationDurationMinutes: 60 })], { id: 2 })
  const result = await repairAssignedTripOrder({ ...config([first, second]), tripIndex: 1 })
  assert.deepEqual(result.routes[0], first)
  assert.deepEqual(result.routes[1].points.map(p => p.facilityId), [1, 3, 2, 9])
  assert.equal(result.after.conflicts, 0)
  assert.ok(result.moves.every(move => move.tripIndex === 1))
  await assert.rejects(repairAssignedTripOrder({ ...config([first, second]), tripIndex: 2 }), /有效趟次/)
})
