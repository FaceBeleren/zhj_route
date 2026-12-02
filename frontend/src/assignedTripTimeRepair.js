import { scheduledAssignedTrips } from './assignedTripPlanning.js'

const roadSources = new Set(['OD_CACHE', 'OD_PRELOAD', 'BAIDU_ONLINE', 'SAME_POINT'])
const clone = value => JSON.parse(JSON.stringify(value))
const fixed = point => point.role !== 'MIDDLE' || point.weightSource === 'ANCHOR'
const identity = point => JSON.stringify([String(point.facilityId), point.longitude, point.latitude])
const edgeKey = (a, b) => JSON.stringify([identity(a), identity(b)])

function validSegment(segment) {
  return segment && roadSources.has(segment.pathSource) && segment.path?.length >= 2
    && Number.isFinite(Number(segment.distance)) && Number(segment.distance) >= 0
    && Number.isFinite(Number(segment.durationMinutes)) && Number(segment.durationMinutes) >= 0
}

export function assignedRepairMetrics(legs, isViolation) {
  // Distance in minutes to the nearest permitted clock time breaks ties between
  // equally many conflicts, allowing incremental progress without changing windows.
  const severity = (point, minute) => {
    if (!isViolation(point, minute)) return 0
    for (let delta = 1; delta <= 1440; delta++) {
      if (!isViolation(point, minute + delta) || !isViolation(point, minute - delta + 2880)) return delta
    }
    return 1440
  }
  return {
    conflicts: legs.reduce((sum, leg) => sum + leg.violationCount, 0),
    tripConflicts: legs.filter(leg => leg.tripTimeViolation).length,
    severity: legs.reduce((sum, leg) => sum + leg.points.filter(p => p.role === 'MIDDLE' && p.timeWindowViolation)
      .reduce((value, p) => value + severity(p, p.arrivalMinutes) + severity(p, p.departureMinutes), 0), 0),
    distance: legs.reduce((sum, leg) => sum + leg.distance, 0)
  }
}

function better(next, previous) {
  // Do not improve one kind of constraint at the expense of the other.
  if (next.conflicts > previous.conflicts || next.tripConflicts > previous.tripConflicts) return false
  if (next.conflicts < previous.conflicts || next.tripConflicts < previous.tripConflicts) return true
  if (next.severity !== previous.severity) return next.severity < previous.severity
  return next.distance < previous.distance - 1
}

export async function repairAssignedTripOrder({ routes, startMinutes, isViolation, resolveRoad, options,
  signal, onProgress = () => {}, maxEvaluations = 3000, timeLimitMs = 120000 }) {
  const check = () => { if (signal?.aborted) throw new DOMException('已取消，原路线保留', 'AbortError') }
  const baseline = clone(routes)
  const cache = new Map()
  baseline.forEach(route => {
    const segments = route.roadSegments || route.segments
    if (route.points?.length < 2 || segments?.length !== route.points.length - 1 || segments.some(segment => !validSegment(segment)))
      throw new Error('时间窗修正需要完整的道路里程、耗时与折线数据，请先生成道路路线。')
    segments.forEach((segment, index) => cache.set(edgeKey(route.points[index], route.points[index + 1]), segment))
  })
  const roadRoute = async (route, points) => {
    const segments = []
    for (let i = 1; i < points.length; i++) {
      check()
      const key = edgeKey(points[i - 1], points[i])
      if (!cache.has(key)) {
        const response = await resolveRoad([points[i - 1], points[i]], options, signal)
        check()
        if (response.segments?.length !== 1 || !validSegment(response.segments[0]))
          throw new Error('候选道路数据不完整或使用直线降级，未采用修正结果。')
        cache.set(key, response.segments[0])
      }
      segments.push(cache.get(key))
    }
    const ordered = points.map((point, index) => ({ ...point, order: index + 1, orderNum: index + 1 }))
    const distance = segments.reduce((sum, segment) => sum + Number(segment.distance), 0)
    const travel = segments.reduce((sum, segment) => sum + Number(segment.durationMinutes), 0)
    const operation = points.reduce((sum, point) => sum + Number(point.operationDurationMinutes || 0), 0)
    return { ...route, points: ordered, sequence: ordered.map(point => point.facilityId), segments, roadSegments: segments,
      distance, roadDistance: distance, planningDistance: distance, displayDistance: distance,
      travelDurationMinutes: travel, planningTravelDurationMinutes: travel, displayTravelDurationMinutes: travel, operationDurationMinutes: operation,
      durationMinutes: travel + operation, totalDurationMinutes: travel + operation, planningTotalDurationMinutes: travel + operation, displayTotalDurationMinutes: travel + operation }
  }
  check()
  const beforeLegs = scheduledAssignedTrips(baseline, startMinutes, isViolation)
  const before = assignedRepairMetrics(beforeLegs, isViolation)
  let current = baseline, currentMetrics = before, evaluations = 0, accepted = 0, limited = false
  const started = Date.now()
  search: while (currentMetrics.conflicts || currentMetrics.tripConflicts) {
    let best, bestMetrics = currentMetrics
    for (let r = 0; r < current.length; r++) {
      const points = current[r].points
      for (let from = 1; from < points.length - 1; from++) {
        if (fixed(points[from])) continue
        for (let to = 1; to < points.length - 1; to++) {
          if (from === to || points.slice(Math.min(from, to), Math.max(from, to) + 1).some(fixed)) continue
          check()
          if (evaluations >= maxEvaluations || Date.now() - started >= timeLimitMs) {
            if (best) { current = best; currentMetrics = bestMetrics; accepted++ }
            limited = true; break search
          }
          const reordered = [...points]
          reordered.splice(to, 0, reordered.splice(from, 1)[0])
          const candidate = [...current]
          candidate[r] = await roadRoute(current[r], reordered)
          const legs = scheduledAssignedTrips(candidate, startMinutes, isViolation)
          const metrics = assignedRepairMetrics(legs, isViolation)
          evaluations++
          if (better(metrics, bestMetrics)) { best = candidate; bestMetrics = metrics }
          onProgress({ evaluations, accepted, conflicts: currentMetrics.conflicts, tripConflicts: currentMetrics.tripConflicts })
          // Yield to the UI even when every directed road edge is already cached.
          await new Promise(resolve => setTimeout(resolve, 0))
        }
      }
    }
    if (!best) break
    current = best; currentMetrics = bestMetrics; accepted++
  }
  check()
  return { routes: current, beforeLegs, afterLegs: scheduledAssignedTrips(current, startMinutes, isViolation),
    before, after: currentMetrics, evaluations, accepted, limited, improved: accepted > 0 }
}
