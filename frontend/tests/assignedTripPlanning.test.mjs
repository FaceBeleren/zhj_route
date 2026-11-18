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
