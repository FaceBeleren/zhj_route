import { scheduledAssignedTrips } from './assignedTripPlanning.js'

const roadSources = new Set(['OD_CACHE', 'OD_PRELOAD', 'BAIDU_ONLINE', 'SAME_POINT'])
const keyFor = (a, b) => JSON.stringify([a, b].map(point => [String(point.facilityId), point.role,
  Number(point.longitude), Number(point.latitude)]))
const valid = segment => segment && roadSources.has(segment.pathSource) && segment.path?.length >= 2
  && Number.isFinite(Number(segment.distance)) && Number(segment.distance) >= 0
  && Number.isFinite(Number(segment.durationMinutes)) && Number(segment.durationMinutes) >= 0

// An unchanged directed edge must retain the accepted plan's travel time. Only
// genuinely new edges are resolved; opening the editor never recalculates prior trips.
export function createAssignedTripEditorRoad(routes, resolveRoad) {
  const edges = new Map()
  routes.forEach(route => {
    const segments = route.roadSegments || route.segments
    if (segments?.length !== route.points.length - 1 || segments.some(segment => !valid(segment)))
      throw new Error('趟次方案道路数据不完整，无法建立调整基准。')
    segments.forEach((segment, index) => edges.set(keyFor(route.points[index], route.points[index + 1]), segment))
  })
  const resolve = async (points, options, signal) => {
    const segments = []
    for (let index = 1; index < points.length; index++) {
      if (signal?.aborted) throw new DOMException('已取消调整', 'AbortError')
      const from = points[index - 1], to = points[index], key = keyFor(from, to)
      if (!edges.has(key)) {
        const tokenIndex = Number(String(from.manualToken || '').split(':')[0])
        const byToken = from.manualToken?.includes(':') && Number.isInteger(tokenIndex) ? routes[tokenIndex] : null
        const belongs = (route, point) => route.points.some(candidate => keyFor(candidate, candidate) === keyFor(point, point))
        const source = byToken || routes.find(route => belongs(route, from) && belongs(route, to))
        const response = await resolveRoad([from, to], { ...options, speedContextPoints: source?.points || points }, signal)
        if (signal?.aborted) throw new DOMException('已取消调整', 'AbortError')
        if (response.segments?.length !== 1 || !valid(response.segments[0])) throw new Error('新增路段缺少完整道路耗时，原方案保留。')
        edges.set(key, response.segments[0])
      }
      segments.push({ ...edges.get(key), order: index })
    }
    return { segments }
  }
  resolve.acceptedEdges = points => points.flatMap(from => points.flatMap(to => {
    const segment = edges.get(keyFor(from, to))
    return segment ? [{ fromManualToken: from.manualToken, toManualToken: to.manualToken, segment }] : []
  }))
  resolve.remember = (points, segments) => {
    if (segments?.length !== points.length - 1 || segments.some(segment => !valid(segment))) throw new Error('全排列缺少完整道路数据。')
    segments.forEach((segment, index) => {
      const key = keyFor(points[index], points[index + 1])
      if (!edges.has(key)) edges.set(key, segment)
    })
  }
  return resolve
}

export function createAssignedTripEditorExact(road, resolveExact) {
  return async (points, options, signal, timing) => {
    const acceptedRoadEdges = road.acceptedEdges(points)
    const response = await resolveExact(points, options, signal, { ...timing, acceptedRoadEdges })
    if (signal?.aborted) throw new DOMException('已取消全排列', 'AbortError')
    if (acceptedRoadEdges.length && response.acceptedRoadEdgesApplied !== true) throw new Error('全排列后端尚未采用当前方案道路基准，请更新并重启后端。')
    road.remember(points, response.originalSegments)
    road.remember(response.points, response.adjustedSegments)
    if (response.timeWindowCandidate) road.remember(response.timeWindowCandidate.points, response.timeWindowCandidate.adjustedSegments)
    return response
  }
}

export function assignedTripEditorSchedules(result, startMinutes, isViolation) {
  return new Map(scheduledAssignedTrips(result.routes, startMinutes, isViolation).map((leg, index) => {
    const points = leg.points.map((point, position) => ({ ...point, order: position + 1 }))
    return [Number(result.routes[index].routeNo), {
      startMinutes: points[0].arrivalMinutes, endMinutes: points.at(-1).departureMinutes,
      startTime: points[0].arrivalTime, endTime: points.at(-1).departureTime,
      points, pointsByOrder: new Map(points.map(point => [point.order, point]))
    }]
  }))
}
