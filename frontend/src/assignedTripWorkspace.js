import { buildRouteOverviewLayers, hasCompleteRoadGeometry } from './routeOverview.js'

const clone = value => JSON.parse(JSON.stringify(value))

export function createAssignedTripWorkspace(payload, context, state) {
  if (!payload.routes?.length || payload.planningStrategy !== 'ASSIGNED_TRIPS') throw new Error('请先生成趟次分组路线。')
  if (payload.routes.some(route => !hasCompleteRoadGeometry(route.points, route.roadSegments || route.segments))) throw new Error('道路数据不完整，不能应用结果。')
  const snapshot = clone(payload)
  const routes = snapshot.routes.map(route => ({ ...route, durationMinutes: Number(route.totalDurationMinutes),
    estimatedVolumeLiter: route.points.filter(point => point.role === 'MIDDLE').reduce((sum, point) => sum + Number(point.estimatedVolumeLiter || 0), 0), points: route.points.map(point => ({ ...point,
    plannedArrivalTime: point.arrivalTime, plannedDepartureTime: point.departureTime })) }))
  const collected = routes.flatMap(route => route.points.filter(point => point.role === 'MIDDLE'))
  const pendingPoints = snapshot.request.pendingPoints || []
  return { payload: snapshot,
    result: { ...snapshot.summary, planningStrategy: 'ASSIGNED_TRIPS', distanceMode: 'ROAD', status: pendingPoints.length ? 'PARTIAL' : 'DONE', routes,
      routeCount: routes.length, assignedPointCount: collected.length, unassignedPointCount: pendingPoints.length,
      assignedWeightKg: collected.reduce((sum, point) => sum + Number(point.estimatedWeightKg || 0), 0), unassignedPoints: pendingPoints },
    context: { ...context, options: clone(context.options), points: clone(context.points),
      initialSourcePoints: clone(state.sourcePoints), initialRoutes: clone(state.routes),
      initialTrips: clone(state.trips), initialQueue: [...state.queue], initialRemainingSelection: [...state.remainingSelection],
      returnToAssignment: true, resumedResult: true }
  }
}

export function assignedTripWorkspaceMatches(workspace, unitId, routeId) {
  return Boolean(workspace && unitId != null && routeId != null && String(workspace.payload.unitId) === String(unitId) && String(workspace.payload.originRouteId) === String(routeId))
}

export function assignedTripWorkspaceLayers(workspace) {
  return buildRouteOverviewLayers(workspace.result.routes, route => route.points, route => route.roadSegments || route.segments)
}

export function assignedTripWorkspaceWorkbook(workspace, generatedAt, scheduleStartDate) {
  const { payload, result, context } = workspace
  return {
    company: { id: payload.unitId, depName: payload.unitName }, sourceRoute: { id: payload.originRouteId, routeName: payload.originRouteName },
    generatedAt, scheduleStartDate, cycleDays: 0,
    points: context.points.map((point, index) => ({ ...point, index, originalOrder: point.originalOrder || index + 1 })),
    schemes: [{ name: '趟次分组（完整路线，未生成每日排班）', status: result.status, applicableDays: [], result: clone(result) }],
    scheduleSchemes: [], fixedDailySchemes: [], fixedMaster: null
  }
}


export function resumeAssignedTripWorkspace(workspace) {
  const context = { ...workspace.context }
  for (const key of ['options', 'points', 'initialSourcePoints', 'initialRoutes', 'initialTrips', 'initialQueue', 'initialRemainingSelection', 'participation']) {
    if (context[key] !== undefined) context[key] = clone(context[key])
  }
  return context
}
