import { summarizeSingleTripMileage } from './singleTripDetours.js'

export function tripEndpoint(anchor, role) {
  if (!anchor) throw new Error('请为每趟选择起点和终点。')
  const { key, label, ...point } = anchor
  return { ...point, role, weightSource: 'ANCHOR', unload: role === 'END' && Boolean(anchor.unload) }
}

export function buildAssignedTripSavePayload(legs, context, queue, disconnectedTrips) {
  const routes = legs.map(leg => ({
    routeNo: leg.no,
    tripNo: leg.no,
    acceptsInsertions: leg.acceptsInsertions,
    routeName: `第${leg.no}趟`,
    pointCount: leg.pointCount,
    estimatedWeightKg: leg.weightKg,
    ratedCapacityKg: context.capacityKg,
    loadRate: context.capacityKg > 0 ? leg.weightKg / context.capacityKg : null,
    vehicleId: context.vehicle?.vehicleId,
    vehicleName: context.vehicle?.vehicleName,
    vehicleType: context.vehicle?.vehicleType,
    plannedStartTime: leg.startTime,
    plannedEndTime: leg.endTime,
    distance: leg.distance,
    roadDistance: leg.distance,
    travelDurationMinutes: leg.segments.reduce((sum, segment) => sum + Number(segment.durationMinutes), 0),
    totalDurationMinutes: leg.durationMinutes,
    operationDurationMinutes: leg.points.reduce((sum, point) => sum + Number(point.operationDurationMinutes || 0), 0),
    terminalUnloadMinutes: Number(leg.points.at(-1).operationDurationMinutes || 0),
    points: leg.points,
    segments: leg.segments,
    roadSegments: leg.segments
  }))
  const pendingPoints = queue.map(index => context.points[index])
  return {
    mode: 'group',
    sourceType: 'EDIT',
    operationType: 'EDIT',
    groupName: context.savedPlan?.groupName || `${context.originRouteName || '路线'} 指定趟次方案`,
    parentGroupId: context.savedPlan?.id,
    rootGroupId: context.savedPlan?.rootGroupId || context.savedPlan?.id,
    versionNo: context.savedPlan ? Number(context.savedPlan.versionNo || 1) + 1 : 1,
    unitId: context.unitId,
    unitName: context.unitName,
    originRouteId: context.originRouteId,
    originRouteName: context.originRouteName,
    planningStrategy: 'ASSIGNED_TRIPS',
    defaultDisplayMode: 'ROAD',
    routes,
    summary: {
      ...summarizeSingleTripMileage(legs),
      disconnectedTrips,
      pendingPointCount: pendingPoints.length,
      overloadedTripCount: legs.filter(leg => leg.weightKg > context.capacityKg + 1e-6).length,
      timeWindowConflictCount: legs.reduce((sum, leg) => sum + leg.violationCount, 0)
    },
    request: { optimizeOptions: context.options, pendingPoints },
    remark: disconnectedTrips.length ? '各趟起终点独立，未计入趟间接驳。' : undefined
  }
}
