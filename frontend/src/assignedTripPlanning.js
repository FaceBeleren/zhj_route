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
    timeBegin: leg.timeBegin,
    timeEnd: leg.timeEnd,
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

export function parseTripClock(value) {
  const match = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(String(value || ''))
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return null
  return Number(match[1]) * 60 + Number(match[2])
}

export function tripTimeRange(trip) {
  const start = parseTripClock(trip.timeBegin), end = parseTripClock(trip.timeEnd)
  if (start == null || end == null || start === end) throw new Error('请为每趟填写有效且不相同的起止时间；结束早于开始表示跨午夜。')
  return { start, end: end < start ? end + 1440 : end }
}

export function pointRestrictionLabel(point) {
  const allow = point.allowTimeBegin || point.allowTimeEnd
    ? `允许 ${point.allowTimeBegin || '不限'}—${point.allowTimeEnd || '不限'}` : ''
  const barred = point.barredTimeBegin && point.barredTimeEnd
    ? `禁止 ${point.barredTimeBegin}—${point.barredTimeEnd}` : ''
  return [allow, barred].filter(Boolean).join('；') || '无时间限制'
}

// Only classify by time overlap; road travel and route feasibility remain separate.
export function assignPointsByTripTime(trips, points, isViolation) {
  const ranges = trips.map(tripTimeRange)
  const indices = trips.map(trip => [...trip.indices])
  const assigned = new Set(indices.flat())
  const pending = []
  let assignedCount = 0
  points.forEach((point, index) => {
    if (assigned.has(index)) return
    const values = ['allowTimeBegin', 'allowTimeEnd', 'barredTimeBegin', 'barredTimeEnd']
    if (values.some(key => point[key] && parseTripClock(point[key]) == null)) {
      pending.push({ index, reason: '时间限制格式无效' }); return
    }
    if (Boolean(point.barredTimeBegin) !== Boolean(point.barredTimeEnd)) {
      pending.push({ index, reason: '禁止时段不完整' }); return
    }
    if (!values.some(key => point[key])) {
      pending.push({ index, reason: '无时间限制，待手动安排' }); return
    }
    const duration = Math.max(0, Math.ceil(Number(point.operationDurationMinutes) || 0))
    const candidates = ranges.map((range, tripIndex) => {
      let overlap = 0, run = 0
      for (let minute = range.start; minute <= range.end; minute++) {
        run = isViolation(point, minute) ? 0 : run + 1
        if (run >= duration + 1) overlap++
      }
      return { tripIndex, overlap }
    }).filter(candidate => candidate.overlap > 0)
    candidates.sort((a, b) => b.overlap - a.overlap || indices[a.tripIndex].length - indices[b.tripIndex].length || a.tripIndex - b.tripIndex)
    if (!candidates.length) pending.push({ index, reason: '各趟时间内没有足够的允许收运时间' })
    else { indices[candidates[0].tripIndex].push(index); assignedCount++ }
  })
  return { indices, pending, assignedCount }
}
