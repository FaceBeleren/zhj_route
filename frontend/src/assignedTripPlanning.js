import { summarizeSingleTripMileage } from './singleTripDetours.js'
import { singleTripTimeline } from './singleTripTimeWindow.js'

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
    targetLoadKg: leg.targetLoadKg,
    lockedFacilityIds: leg.lockedFacilityIds,
    routeName: `第${leg.no}趟`,
    pointCount: leg.pointCount,
    estimatedWeightKg: leg.weightKg,
    ratedCapacityKg: context.capacityKg,
    maxCapacityKg: context.capacityKg,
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
      tripTimeConflictCount: legs.filter(leg => leg.tripTimeViolation).length,
      timeWindowConflictCount: legs.reduce((sum, leg) => sum + leg.violationCount, 0)
    },
    request: { optimizeOptions: context.options, pendingPoints, participation: context.participation },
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
  const originalTrip = new Map()
  const occurrences = new Map()
  trips.forEach((trip, tripIndex) => trip.indices.forEach(index => {
    originalTrip.set(index, tripIndex)
    occurrences.set(index, (occurrences.get(index) || 0) + 1)
  }))
  const restricted = point => ['allowTimeBegin', 'allowTimeEnd', 'barredTimeBegin', 'barredTimeEnd'].some(key => point[key])
  // Re-evaluate automatically assigned restricted points; preserve locks and repeated collections.
  const indices = trips.map(trip => trip.indices.filter(index => !restricted(points[index])
    || (trip.lockedIndices || []).includes(index) || occurrences.get(index) > 1))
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
      // Trip interval is [start, end): service must start before end.
      for (let minute = range.start; minute < range.end; minute++) {
        run = isViolation(point, minute) ? 0 : run + 1
        // A positive-duration operation may finish exactly at end, but may not start there.
        if (run >= Math.max(1, duration) && (duration === 0 || !isViolation(point, minute + 1))) overlap++
      }
      return { tripIndex, overlap }
    }).filter(candidate => candidate.overlap > 0 && trips[candidate.tripIndex].acceptsInsertions !== false)
    candidates.sort((a, b) => a.tripIndex - b.tripIndex)
    if (!candidates.length) pending.push({ index, reason: '各趟时间内没有足够的允许收运时间' })
    else { indices[candidates[0].tripIndex].push(index); if (originalTrip.get(index) !== candidates[0].tripIndex) assignedCount++ }
  })
  return { indices, pending, assignedCount }
}


// Seeded geographic grouping: existing members stay fixed; only pending points move.
export function assignPointsByTripLocation(trips, points, isViolation) {
  const valid = point => point && point.longitude != null && point.longitude !== ''
    && point.latitude != null && point.latitude !== '' && Number.isFinite(Number(point.longitude))
    && Number.isFinite(Number(point.latitude)) && Math.abs(Number(point.longitude)) <= 180 && Math.abs(Number(point.latitude)) <= 90
  const center = members => ({ longitude: members.reduce((sum, p) => sum + Number(p.longitude), 0) / members.length,
    latitude: members.reduce((sum, p) => sum + Number(p.latitude), 0) / members.length })
  const distance = (a, b) => {
    const rad = Math.PI / 180
    const h = Math.sin((a.latitude - b.latitude) * rad / 2) ** 2
      + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin((a.longitude - b.longitude) * rad / 2) ** 2
    return 2 * 6371000 * Math.asin(Math.sqrt(Math.min(1, h)))
  }
  const fixed = trips.map(trip => [...trip.indices])
  const assigned = new Set(fixed.flat())
  const pending = []
  const candidates = []
  const eligible = trips.map(trip => {
    if (trip.timeBegin || trip.timeEnd) tripTimeRange(trip)
    return trip.acceptsInsertions !== false
  })
  points.forEach((point, index) => {
    if (assigned.has(index)) return
    if (!valid(point)) { pending.push({ index, reason: '缺少有效经纬度' }); return }
    const restricted = ['allowTimeBegin', 'allowTimeEnd', 'barredTimeBegin', 'barredTimeEnd'].some(key => point[key])
    let choices = trips.flatMap((trip, tripIndex) => {
      if (!eligible[tripIndex]) return []
      if (!restricted) return [tripIndex]
      if (!trip.timeBegin || !trip.timeEnd) return []
      return assignPointsByTripTime([{ ...trip, indices: [] }], [point], isViolation).assignedCount ? [tripIndex] : []
    })
    if (restricted) choices = choices.slice(0, 1)
    if (!choices.length) pending.push({ index, reason: '没有接收待分配点且符合时间限制的趟次' })
    else candidates.push({ index, choices })
  })
  const centers = fixed.map(members => {
    const coordinates = members.map(index => points[index]).filter(valid)
    return coordinates.length ? center(coordinates) : null
  })
  // Empty trips use farthest available seeds, never the shared parking/disposal site.
  const seeds = new Set()
  trips.forEach((trip, tripIndex) => {
    if (centers[tripIndex] || !eligible[tripIndex]) return
    const options = candidates.filter(item => item.choices.includes(tripIndex) && !seeds.has(item.index))
    options.sort((a, b) => {
      const existing = centers.filter(Boolean)
      const score = item => existing.length ? Math.min(...existing.map(c => distance(points[item.index], c))) : 0
      return score(b) - score(a) || a.index - b.index
    })
    if (options.length) { centers[tripIndex] = points[options[0].index]; seeds.add(options[0].index) }
  })
  let indices = fixed.map(items => [...items]), previous = ''
  for (let iteration = 0; iteration < 30; iteration++) {
    indices = fixed.map(items => [...items])
    candidates.forEach(item => {
      const choices = item.choices.filter(index => centers[index])
      choices.sort((a, b) => distance(points[item.index], centers[a]) - distance(points[item.index], centers[b])
        || indices[a].length - indices[b].length || a - b)
      if (choices.length) indices[choices[0]].push(item.index)
    })
    const signature = JSON.stringify(indices)
    if (signature === previous) break
    previous = signature
    indices.forEach((members, index) => {
      const coordinates = members.map(i => points[i]).filter(valid)
      if (coordinates.length) centers[index] = center(coordinates)
    })
  }
  const finalAssigned = new Set(indices.flat())
  candidates.filter(item => !finalAssigned.has(item.index)).forEach(item => pending.push({ index: item.index, reason: '没有可用的地理分组中心' }))
  return { indices, pending, assignedCount: candidates.filter(item => finalAssigned.has(item.index)).length }
}


export function applyAssignedTripOrderResult(routes, result) {
  if (result.routes?.length !== routes.length) throw new Error('调序不能增加或删除趟次。')
  const identity = p => JSON.stringify([String(p.facilityId), p.role, Number(p.longitude), Number(p.latitude)])
  return routes.map((original, index) => {
    const edited = result.routes[index]
    const before = original.points, after = edited.points
    if (!after?.length || identity(before[0]) !== identity(after[0]) || identity(before.at(-1)) !== identity(after.at(-1))
      || JSON.stringify(before.map(identity).sort()) !== JSON.stringify(after.map(identity).sort()))
      throw new Error('只能调整趟内顺序，不能改变起终点或点位归属。')
    const anchors = list => list.flatMap((p, i) => p.weightSource === 'ANCHOR' || ['START', 'END', 'VIA'].includes(p.role) ? [[i, identity(p)]] : [])
    if (JSON.stringify(anchors(before)) !== JSON.stringify(anchors(after))) throw new Error('固定途经锚点不能移动。')
    const segments = edited.roadSegments || edited.segments
    if (segments?.length !== after.length - 1) throw new Error('调整后的道路分段不完整。')
    return { ...original, points: after.map(({ manualToken, comparisonSelected, comparisonArrivalTime, comparisonDepartureTime, ...p }) => p),
      segments, roadSegments: segments, distance: edited.distance, durationMinutes: edited.durationMinutes }
  })
}


const windowFields = ['allowTimeBegin', 'allowTimeEnd', 'barredTimeBegin', 'barredTimeEnd']

// Validate the complete draft before applying any changes to the plan.
export function applyAssignedTimeWindows(routes, points, draft) {
  if (routes.length !== draft.trips.length || routes.some((route, i) => draft.trips[i].id != null && route.id !== draft.trips[i].id)) throw new Error('趟次已变化，请重新打开时间窗编辑。')
  draft.trips.forEach(trip => { if (trip.timeBegin || trip.timeEnd) tripTimeRange(trip) })
  const overrides = new Map(draft.points.map(point => {
    windowFields.forEach(key => {
      if (point[key] && parseTripClock(point[key]) == null) throw new Error('点位时间格式无效。')
    })
    if (Boolean(point.barredTimeBegin) !== Boolean(point.barredTimeEnd)) throw new Error('禁止时段请同时填写开始和结束，或同时清空。')
    return [String(point.facilityId), Object.fromEntries(windowFields.map(key => [key, point[key] || null]))]
  }))
  const update = point => overrides.has(String(point.facilityId)) && point.role !== 'START' && point.role !== 'END'
    ? { ...point, ...overrides.get(String(point.facilityId)) } : { ...point }
  return {
    routes: routes.map((route, index) => ({ ...route, timeBegin: draft.trips[index].timeBegin || '',
      timeEnd: draft.trips[index].timeEnd || '', points: route.points.map(update) })),
    points: points.map(update)
  }
}

export function scheduledAssignedTrips(routes, startMinutes, isViolation) {
  let cursor = startMinutes, previousStart = null
  return routes.map((route, index) => {
    let range
    if (route.timeBegin || route.timeEnd) {
      range = tripTimeRange(route)
      const day = Math.floor((previousStart ?? startMinutes) / 1440) * 1440
      range = { start: range.start + day, end: range.end + day }
      if (previousStart != null && range.start < previousStart) { range.start += 1440; range.end += 1440 }
      previousStart = range.start
    }
    const timeline = singleTripTimeline(route, {}, Math.max(cursor, range?.start ?? cursor), isViolation, undefined, false)
    cursor = timeline.endMinutes
    const leg = timeline.legs[0]
    return { ...leg, no: index + 1,
      weightKg: leg.points.reduce((sum, point) => sum + (point.role === 'MIDDLE' ? Number(point.estimatedWeightKg || 0) : 0), 0),
      acceptsInsertions: route.acceptsInsertions, timeBegin: route.timeBegin, timeEnd: route.timeEnd,
      targetLoadKg: route.targetLoadKg, lockedFacilityIds: route.lockedFacilityIds,
      tripTimeViolation: Boolean(range && (leg.points[0].arrivalMinutes >= range.end || cursor > range.end)) }
  })
}
