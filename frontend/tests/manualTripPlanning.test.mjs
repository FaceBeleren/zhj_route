import test from 'node:test'
import assert from 'node:assert/strict'
import { calculateManualTrips } from '../src/manualTripPlanning.js'
import { summarizeSingleTripMileage } from '../src/singleTripDetours.js'

const start = { facilityId: 'S', role: 'START' }
const terminal = { facilityId: 'E', role: 'END', operationDurationMinutes: 10 }
const a = { facilityId: 'A', role: 'MIDDLE', operationDurationMinutes: 5, estimatedWeightKg: 800 }
const b = { facilityId: 'B', role: 'MIDDLE', estimatedWeightKg: 600 }

function road(from, to, distance = 1000) {
  return { distance, durationMinutes: 4, pathSource: 'OD_CACHE', path: [from, to] }
}

const returnLeg = { returnOnly: true, points: [terminal, start], segments: [road(terminal, start, 2000)] }
const config = { start, terminal, returnLeg, unloadMinutes: 10, startMinutes: 360, onProgress: () => {},
  isViolation: (point, time) => point.facilityId === 'B' && time > 385 }

test('手动分成一趟一个点，第二趟从处理厂出发并延续卸料时间', async () => {
  const calls = []
  const legs = await calculateManualTrips([[a], [b]], {
    ...config,
    resolveRoad: async points => {
      calls.push(points.map(point => point.facilityId))
      return { segments: points.slice(1).map((point, index) => road(points[index], point)) }
    }
  })
  assert.deepEqual(calls, [['S', 'A', 'E'], ['E', 'B', 'E']])
  assert.deepEqual(legs.slice(0, 2).map(leg => leg.pointCount), [1, 1])
  assert.equal(legs[1].points[1].arrivalMinutes, 387)
  assert.equal(legs[1].violationCount, 1)
  const mileage = summarizeSingleTripMileage(legs)
  assert.deepEqual(mileage.rows.map(row => row.meters), [1000, 0, 1000, 1000, 0, 1000, 2000])
  assert.equal(mileage.totalMeters, 6000)
})

test('合并后按用户指定的点序算一趟，载重和返场开关不改变点序', async () => {
  const legs = await calculateManualTrips([[b, a]], {
    ...config,
    capacityKg: 1000,
    returnLeg: null,
    resolveRoad: async points => ({ segments: points.slice(1).map((point, index) => road(points[index], point)) })
  })
  assert.equal(legs.length, 1)
  assert.deepEqual(legs[0].points.map(point => point.facilityId), ['S', 'B', 'A', 'E'])
  assert.equal(summarizeSingleTripMileage(legs).totalMeters, 3000)
})

test('道路折线缺失时中止复算', async () => {
  await assert.rejects(calculateManualTrips([[a]], {
    ...config, resolveRoad: async () => ({ segments: [road(start, a), { ...road(a, terminal), pathSource: 'DIRECT' }] })
  }), /第1趟道路数据不完整/)
})
