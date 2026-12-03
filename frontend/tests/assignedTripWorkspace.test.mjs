import test from 'node:test'
import assert from 'node:assert/strict'
import { createAssignedTripWorkspace, assignedTripWorkspaceMatches, assignedTripWorkspaceLayers, assignedTripWorkspaceWorkbook, resumeAssignedTripWorkspace } from '../src/assignedTripWorkspace.js'
import { buildAssignedTripSavePayload, scheduledAssignedTrips } from '../src/assignedTripPlanning.js'
import { createAssignedTripEditorRoad } from '../src/assignedTripEditor.js'

function fixture() {
  const a = { facilityId: 1, role: 'START', longitude: 118, latitude: 36, operationDurationMinutes: 0 }
  const b = { facilityId: 2, role: 'MIDDLE', facilityName: '已调序收运点', longitude: 118.1, latitude: 36, operationDurationMinutes: 14, estimatedWeightKg: 100 }
  const c = { facilityId: 3, role: 'END', longitude: 118.2, latitude: 36, operationDurationMinutes: 15, unload: true }
  const pending = { facilityId: 4, role: 'MIDDLE', facilityName: '待分配点', longitude: 118.3, latitude: 36 }
  const segments = [[a, b], [b, c]].map(([a, b]) => ({ distance: 1000, durationMinutes: 10, pathSource: 'OD_CACHE', path: [a, b] }))
  const routes = [{ id: 9, points: [a, b, c], segments, timeBegin: '08:00', timeEnd: '09:00', lockedFacilityIds: [2], timeWindowRepairConfirmation: 'confirmed' }]
  const trips = [{ id: 9, indices: [0], lockedIndices: [0], waypoints: [], startKey: 'parking:1', endKey: 'terminal:3' }]
  const resolve = () => {}
  const context = { unitId: 'companyA', unitName: '公司A', originRouteId: 3611, originRouteName: '岗位A', capacityKg: 1000,
    options: { plannedStartTime: '06:00' }, startMinutes: 360, points: [b, pending], resolve,
    participation: { mode: 'SCHEME', schemeName: '方案1', facilityIds: [2, 4] } }
  const payload = buildAssignedTripSavePayload(scheduledAssignedTrips(routes, 360, () => false), context, [1], [])
  const state = { routes, trips, queue: [1], remainingSelection: [1], sourcePoints: [b, pending] }
  return { routes, payload, context, state }
}

test('应用返回保留最终道路点序、实际时间、锁定和逐趟确认，且不重新计算路线', () => {
  const f = fixture(), workspace = createAssignedTripWorkspace(f.payload, f.context, f.state)
  assert.equal(workspace.result.planningStrategy, 'ASSIGNED_TRIPS')
  assert.equal(workspace.result.routes[0].plannedStartTime, '06:00')
  assert.equal(workspace.result.routes[0].points[1].plannedArrivalTime, '06:10')
  assert.equal(workspace.result.routes[0].points[1].plannedDepartureTime, '06:24')
  assert.deepEqual(workspace.result.routes[0].lockedFacilityIds, [2])
  assert.equal(workspace.result.routes[0].timeWindowRepairConfirmation, 'confirmed')
  assert.equal(workspace.result.unassignedPointCount, 1)
  assert.equal(workspace.result.status, 'PARTIAL')
  f.routes[0].points[1].facilityName = '后续未应用编辑'
  assert.equal(workspace.result.routes[0].points[1].facilityName, '已调序收运点')
})

test('继续编辑恢复趟次配置、待插入顺序及方法，取消编辑不污染已返回结果', () => {
  const f = fixture(), workspace = createAssignedTripWorkspace(f.payload, f.context, f.state)
  const resumed = resumeAssignedTripWorkspace(workspace)
  assert.equal(resumed.resolve, f.context.resolve)
  assert.deepEqual(resumed.initialQueue, [1])
  assert.deepEqual(resumed.initialTrips[0].lockedIndices, [0])
  assert.equal(resumed.returnToAssignment, true)
  resumed.initialRoutes[0].points[1].facilityName = '未应用'
  resumed.initialTrips[0].indices = []
  resumed.options.plannedStartTime = '09:00'
  assert.equal(workspace.context.initialRoutes[0].points[1].facilityName, '已调序收运点')
  assert.deepEqual(workspace.context.initialTrips[0].indices, [0])
  assert.equal(workspace.context.options.plannedStartTime, '06:00')
})

test('导出只含趟次分组最终完整方案及待分配点，不生成每日频次排班或混入其他策略', () => {
  const f = fixture(), workspace = createAssignedTripWorkspace(f.payload, f.context, f.state)
  const request = assignedTripWorkspaceWorkbook(workspace, 'now', '2026-12-03')
  assert.equal(request.schemes.length, 1)
  assert.equal(request.schemes[0].result.routes[0].points[1].plannedArrivalTime, '06:10')
  assert.equal(request.schemes[0].result.routes[0].durationMinutes, 49)
  assert.equal(request.schemes[0].result.unassignedPoints[0].facilityId, 4)
  assert.deepEqual(request.scheduleSchemes, [])
  assert.deepEqual(request.schemes[0].applicableDays, [])
  assert.equal(request.fixedMaster, null)
  assert.equal(request.company.id, 'companyA')
  request.schemes[0].result.routes[0].points.reverse()
  assert.deepEqual(workspace.result.routes[0].points.map(p => p.facilityId), [1, 2, 3])
})

test('流水对照图层沿用最终道路和趟次顺序，切换岗位不能误用之前结果', async () => {
  const f = fixture(), workspace = createAssignedTripWorkspace(f.payload, f.context, f.state)
  const layers = assignedTripWorkspaceLayers(workspace)
  assert.deepEqual(layers[0].points.map(p => p.facilityId), [1, 2, 3])
  assert.equal(layers[0].segments[0].durationMinutes, 10)
  assert.equal(assignedTripWorkspaceMatches(workspace, 'companyA', '3611'), true)
  assert.equal(assignedTripWorkspaceMatches(workspace, 'companyB', 3611), false)
  assert.equal(assignedTripWorkspaceMatches(workspace, 'companyA', 3612), false)
  const road = createAssignedTripEditorRoad(workspace.context.initialRoutes, async () => { throw new Error('不应重算原道路') })
  const response = await road(workspace.context.initialRoutes[0].points, {})
  assert.equal(response.segments[0].durationMinutes, 10)
})

test('无路线或道路缺失不能应用返回', () => {
  const f = fixture()
  assert.throws(() => createAssignedTripWorkspace({ ...f.payload, routes: [] }, f.context, f.state), /生成/)
  f.payload.routes[0].roadSegments = []
  assert.throws(() => createAssignedTripWorkspace(f.payload, f.context, f.state), /道路/)
})
