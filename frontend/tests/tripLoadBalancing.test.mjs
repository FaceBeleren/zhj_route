import test from 'node:test'
import assert from 'node:assert/strict'
import { balanceTripLoads } from '../src/tripLoadBalancing.js'
const point = (estimatedWeightKg, longitude = 117) => ({ estimatedWeightKg, longitude, latitude: 36 })
const trip = indices => ({ indices, lockedIndices: [], acceptsInsertions: true })
const run = (trips, points, mode = 'FRONT', extra = {}) => balanceTripLoads(trips, points, 1000, { mode, targetRate: 100, preference: 'LOAD', ...extra }, () => false)
test('独立执行前不改变初始分组；两趟前满后余与平均模式不同', () => {
  const trips = [trip([0]), trip([1, 2, 3, 4])]
  const points = [point(400), point(400), point(200), point(300), point(300)]
  const front = run(trips, points)
  assert.deepEqual(front.targets, [1000, 600])
  assert.deepEqual(front.loads, [1000, 600])
  const average = run(trips, points, 'AVERAGE')
  assert.deepEqual(average.targets, [800, 800])
  assert.deepEqual(average.loads, [800, 800])
  assert.deepEqual(trips.map(t => t.indices), [[0], [1, 2, 3, 4]])
  assert.deepEqual(front.indices.flat().sort(), [0, 1, 2, 3, 4])
})
test('三趟前趟优先和目标装载率', () => {
  const points = Array.from({ length: 12 }, () => point(200))
  const trips = [trip([0, 1]), trip([2, 3]), trip([4, 5, 6, 7, 8, 9, 10, 11])]
  assert.deepEqual(run(trips, points).loads, [1000, 1000, 400])
  const result = run(trips, points, 'FRONT', { targetRate: 90 })
  assert.deepEqual(result.targets, [900, 900, 600])
  assert.ok(result.loads.every(weight => weight <= 1000))
})
test('手动锁定、关闭接收和时间不匹配阻止移动并提示未达目标', () => {
  const points = [point(200), point(800), point(600)]
  const trips = [trip([0]), { ...trip([1, 2]), lockedIndices: [1, 2] }]
  assert.deepEqual(run(trips, points).loads, [200, 1400])
  assert.ok(run(trips, points).warnings.some(text => text.includes('超载')))
  trips[1].lockedIndices = []
  trips[0].acceptsInsertions = false
  assert.deepEqual(run(trips, points).loads, [200, 1400])
  trips[0].acceptsInsertions = true
  points[1].allowTimeBegin = points[2].allowTimeBegin = '10:00'
  points[1].allowTimeEnd = points[2].allowTimeEnd = '11:00'
  assert.deepEqual(run(trips, points).loads, [200, 1400])
})
test('交换两个不可拆点才能达到目标', () => {
  const points = [point(600), point(300), point(400), point(300)]
  const result = run([trip([0, 1]), trip([2, 3])], points)
  assert.deepEqual(result.loads, [1000, 600])
  assert.ok(result.moves.some(move => move.incoming.length))
})
test('自定义目标、无效重量和总容量不足', () => {
  const trips = [{ ...trip([0]), targetLoadKg: 600 }, { ...trip([1, 2]), targetLoadKg: 1000 }]
  const points = [point(400), point(200), point(1000)]
  assert.deepEqual(run(trips, points, 'CUSTOM').loads, [600, 1000])
  assert.throws(() => run(trips, [point(null), point(200), point(1000)]), /重量未知/)
  assert.throws(() => run(trips, points, 'FRONT', { targetRate: 101 }), /目标装载率/)
  assert.throws(() => run([{ ...trip([0]), targetLoadKg: 1100 }], points, 'CUSTOM'), /目标重量/)
  const result = run([trip([0]), trip([1])], [point(1200), point(1200)])
  assert.ok(result.warnings.some(text => text.includes('总容量')))
})
test('相同重量候选优先从地理边界转移', () => {
  const points = [point(400, 117), point(600, 117.1), point(600, 119)]
  const result = run([trip([0]), trip([1, 2])], points)
  assert.ok(result.indices[0].includes(1))
  assert.ok(!result.indices[0].includes(2))
})

test('配置了时段也不能把受限点移入禁止时间', () => {
  const trips = [{ ...trip([0]), timeBegin: '06:00', timeEnd: '08:00' },
    { ...trip([1, 2]), timeBegin: '09:00', timeEnd: '11:00' }]
  const points = [point(200), { ...point(800), allowTimeBegin: '09:00', allowTimeEnd: '11:00' },
    { ...point(600), allowTimeBegin: '09:00', allowTimeEnd: '11:00' }]
  const result = balanceTripLoads(trips, points, 1000, { mode: 'FRONT', targetRate: 100 },
    (p, minute) => p.allowTimeBegin && (minute < 540 || minute > 660))
  assert.deepEqual(result.loads, [200, 1400])
})
test('重复收运点保留原趟归属，不参与自动转移', () => {
  const trips = [trip([0]), trip([0, 1])]
  const result = run(trips, [point(600), point(400)])
  assert.ok(result.indices[0].includes(0))
  assert.ok(result.indices[1].includes(0))
})

test('默认地理优先保留西侧远端片区，宁可不凑满重量', () => {
  const points = [point(400, 117.02), point(100, 117.018), point(100, 117.016),
    point(300, 116.95), point(300, 116.951), point(400, 117.012)]
  const trips = [trip([0]), trip([1, 2, 3, 4, 5])]
  const result = balanceTripLoads(trips, points, 1000, { mode: 'FRONT', targetRate: 100 }, () => false)
  assert.ok(result.indices[1].includes(3))
  assert.ok(result.indices[1].includes(4))
  assert.ok(result.warnings.some(w => w.includes('地理集中优先')))
  assert.deepEqual(result.indices.flat().sort(), [0, 1, 2, 3, 4, 5])
})
test('地理优先允许邻近边界点转移，目标范围内不继续凑重', () => {
  const points = [point(500, 117), point(300, 117.001), point(200, 117.002), point(600, 117.003)]
  const result = balanceTripLoads([trip([0]), trip([1, 2, 3])], points, 1000, { mode: 'FRONT', targetRate: 100 }, () => false)
  assert.ok(result.moves.length > 0)
  assert.ok(result.loads.every(w => w <= 1000))
  const settled = balanceTripLoads([trip([0]), trip([1])], [point(960), point(640)], 1000, { mode: 'FRONT', targetRate: 100 }, () => false)
  assert.equal(settled.moves.length, 0)
})

test('装载调整不能把5点以后可收的点从第一趟移到第二趟', () => {
  const points = [{ ...point(600), allowTimeBegin: '05:00' }, point(600), point(400)]
  const trips = [{ ...trip([0, 1]), timeBegin: '04:00', timeEnd: '07:00' }, { ...trip([2]), timeBegin: '08:00', timeEnd: '11:00' }]
  for (const preference of ['GEO', 'LOAD']) {
    const result = balanceTripLoads(trips, points, 1000, { mode: 'AVERAGE', targetRate: 100, preference },
      (p, minute) => Boolean(p.allowTimeBegin) && minute % 1440 < 300)
    assert.ok(result.indices[0].includes(0))
    assert.ok(!result.indices[1].includes(0))
  }
})

test('装载调整不能把结束时刻才允许收运的点移入前趟', () => {
  const trips = [{ ...trip([0]), timeBegin: '04:00', timeEnd: '07:00' }, { ...trip([1, 2]), timeBegin: '08:00', timeEnd: '11:00' }]
  const points = [point(400), { ...point(600), allowTimeBegin: '07:00' }, point(600)]
  const result = balanceTripLoads(trips, points, 1000, { mode: 'FRONT', targetRate: 100, preference: 'LOAD' },
    (p, minute) => Boolean(p.allowTimeBegin) && minute % 1440 < 420)
  assert.ok(result.indices[1].includes(1))
  assert.ok(!result.indices[0].includes(1))
})
