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

function windowDeviation(point, minute, isViolation) {
  if (!isViolation(point, minute)) return 0
  for (let delta = 1; delta <= 1440; delta++) {
    if (!isViolation(point, minute + delta) || !isViolation(point, minute - delta + 2880)) return delta
  }
  return 1440
}

const windowKey = point => {
  const values = ['allowTimeBegin', 'allowTimeEnd', 'barredTimeBegin', 'barredTimeEnd'].map(key => {
    const value = String(point[key] || '')
    return value && value.split(':').map(part => part.padStart(2, '0')).concat(value.split(':').length === 2 ? ['00'] : []).join(':')
  })
  return values.some(Boolean) ? JSON.stringify(values) : null
}

// Temporary blocks exist only during this search. No parent/child point data is created.
export function* assignedRepairMoves(route, leg, isViolation, phase = 'ALL') {
  const points = route.points
  const blocks = []
  for (let from = 1; from < points.length - 1;) {
    const key = !fixed(points[from]) && windowKey(points[from])
    let end = from + 1
    if (key) while (end < points.length - 1 && !fixed(points[end]) && windowKey(points[end]) === key) end++
    if (end - from > 1 && leg.points.slice(from, end).some(point => point.timeWindowViolation)) blocks.push({ from, count: end - from })
    from = end
  }
  const conflicts = [], others = []
  points.forEach((point, from) => {
    if (!fixed(point)) (leg.points[from].timeWindowViolation ? conflicts : others).push({ from, count: 1 })
  })
  const seen = new Set()
  const sources = phase === 'BLOCK' ? blocks : phase === 'CONFLICT' ? conflicts : phase === 'OTHER' ? others : [...blocks, ...conflicts, ...others]
  for (const { from, count } of sources) {
    let lower = from, upper = from + count
    while (lower > 0 && !fixed(points[lower - 1])) lower--
    while (upper < points.length && !fixed(points[upper])) upper++
    const block = points.slice(from, from + count)
    const remaining = points.map((point, index) => ({ point, index })).filter((_, index) => index < from || index >= from + count)
    const segments = route.roadSegments || route.segments
    const offsets = [0]
    for (let i = 1; i < count; i++) offsets.push(offsets[i - 1] + Number(block[i - 1].operationDurationMinutes || 0) + Number(segments[from + i - 1].durationMinutes))
    const blockDuration = offsets.at(-1) + Number(block.at(-1).operationDurationMinutes || 0)
    const targets = []
    for (let to = lower; to <= upper - count; to++) {
      if (to === from) continue
      // Existing arrival times only rank candidate slots; acceptance always resolves
      // the changed road edges and recomputes every trip with its real service time.
      const arrival = leg.points[remaining[to].index].arrivalMinutes - (to > from ? blockDuration : 0)
      const penalty = block.reduce((sum, point, index) => sum + windowDeviation(point, arrival + offsets[index], isViolation), 0)
      targets.push({ to, penalty })
    }
    targets.sort((a, b) => a.penalty - b.penalty || Math.abs(a.to - from) - Math.abs(b.to - from))
    for (const { to } of targets) {
      const reordered = remaining.map(item => item.point)
      reordered.splice(to, 0, ...block)
      const signature = JSON.stringify(reordered.map(point => [identity(point), point.role]))
      if (seen.has(signature)) continue
      seen.add(signature)
      yield { points: reordered, from, to, count, facilityNames: block.map(point => point.facilityName || String(point.facilityId)) }
    }
  }
}

export function assignedRepairMetrics(legs, isViolation) {
  return {
    conflicts: legs.reduce((sum, leg) => sum + leg.violationCount, 0),
    severity: legs.reduce((sum, leg) => sum + leg.points.filter(p => p.role === 'MIDDLE' && p.timeWindowViolation)
      .reduce((value, p) => value + windowDeviation(p, p.arrivalMinutes, isViolation), 0), 0),
    distance: legs.reduce((sum, leg) => sum + leg.distance, 0)
  }
}

function better(next, previous) {
  if (next.conflicts > previous.conflicts) return false
  if (next.conflicts < previous.conflicts) return true
  if (next.severity !== previous.severity) return next.severity < previous.severity
  return next.distance < previous.distance - 1
}

// Persist only a timing fingerprint, so confirmation survives a saved version's new DB IDs.
export function assignedTripRepairSignature(routes, startMinutes, tripIndex) {
  return JSON.stringify([Number(startMinutes), routes.slice(0, tripIndex + 1).map(route => [
    route.points.map(point => [String(point.facilityId), point.role, Number(point.longitude), Number(point.latitude),
      Number(point.operationDurationMinutes || 0), windowKey(point)]),
    (route.roadSegments || route.segments).map(segment => [Number(segment.distance), Number(segment.durationMinutes)])
  ])])
}

export function assignedTripRepairStates(routes, startMinutes, isViolation) {
  const legs = scheduledAssignedTrips(routes, startMinutes, isViolation)
  let blockedBy = null
  return legs.map((leg, index) => {
    const confirmed = routes[index].timeWindowRepairConfirmation === assignedTripRepairSignature(routes, startMinutes, index)
    const state = { index, confirmed, conflicts: leg.violationCount, canRepair: blockedBy == null, blockedBy,
      startTime: leg.points[0].arrivalTime, endTime: leg.points.at(-1).departureTime }
    if (blockedBy == null && leg.violationCount && !confirmed) blockedBy = index
    return state
  })
}

export async function repairAssignedTripOrder({ routes, startMinutes, isViolation, resolveRoad, options,
  tripIndex = null, signal, onProgress = () => {}, maxEvaluations = 3000, timeLimitMs = 120000 }) {
  const check = () => { if (signal?.aborted) throw new DOMException('已取消，原路线保留', 'AbortError') }
  const baseline = clone(routes)
  if (tripIndex != null && (!Number.isInteger(tripIndex) || tripIndex < 0 || tripIndex >= baseline.length)) throw new Error('请选择有效趟次。')
  const prefix = rows => tripIndex == null ? rows : rows.slice(0, tripIndex + 1)
  const timed = rows => scheduledAssignedTrips(prefix(rows), startMinutes, isViolation)
  const metricsFor = legs => assignedRepairMetrics(tripIndex == null ? legs : [legs[tripIndex]], isViolation)
  if (tripIndex != null) {
    const earlier = timed(baseline).slice(0, tripIndex).findIndex((leg, index) => leg.violationCount
      && baseline[index].timeWindowRepairConfirmation !== assignedTripRepairSignature(baseline, startMinutes, index))
    if (earlier >= 0) throw new Error(`请先修正并确认第${earlier + 1}趟。`)
  }
  const cache = new Map()
  prefix(baseline).forEach(route => {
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
        const response = await resolveRoad([points[i - 1], points[i]], { ...options, speedContextPoints: points }, signal)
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
  const beforeLegs = timed(baseline)
  const before = metricsFor(beforeLegs)
  let current = baseline, currentMetrics = before, evaluations = 0, accepted = 0, limited = false
  const moves = []
  let blockMoves = 0
  const started = Date.now()
  search: while (currentMetrics.conflicts) {
    let best, bestMetrics = currentMetrics, bestMove
    const currentLegs = timed(current)
    for (const phase of ['BLOCK', 'CONFLICT', 'OTHER']) for (const r of (tripIndex == null ? current.map((_, index) => index) : [tripIndex])) {
      for (const move of assignedRepairMoves(current[r], currentLegs[r], isViolation, phase)) {
        check()
        if (evaluations >= maxEvaluations || Date.now() - started >= timeLimitMs) {
          if (best) {
            current = best; currentMetrics = bestMetrics; accepted++
            moves.push(bestMove); if (bestMove.count > 1) blockMoves++
          }
          limited = true; break search
        }
        const candidate = [...current]
        candidate[r] = await roadRoute(current[r], move.points)
        const legs = timed(candidate)
        const metrics = metricsFor(legs)
        evaluations++
        const improves = better(metrics, bestMetrics)
        if (improves) {
          best = candidate; bestMetrics = metrics
          const { points, ...detail } = move
          bestMove = { ...detail, tripIndex: r }
        }
        const constraintImprovement = improves && (metrics.conflicts < currentMetrics.conflicts
          || metrics.severity < currentMetrics.severity)
        if (constraintImprovement) {
          current = best; currentMetrics = bestMetrics; accepted++
          moves.push(bestMove); if (bestMove.count > 1) blockMoves++
        }
        onProgress({ evaluations, accepted, blockMoves, candidateSize: move.count, conflicts: currentMetrics.conflicts })
        await new Promise(resolve => setTimeout(resolve, 0))
        // Use the first verified time improvement immediately, then repair the next conflict.
        if (constraintImprovement) continue search
      }
    }
    if (!best) break
    current = best; currentMetrics = bestMetrics; accepted++
    moves.push(bestMove); if (bestMove.count > 1) blockMoves++
  }
  check()
  return { routes: current, beforeLegs, afterLegs: timed(current), tripIndex,
    before, after: currentMetrics, evaluations, accepted, blockMoves, moves, limited, improved: accepted > 0 }
}
