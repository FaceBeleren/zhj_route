import { assignPointsByTripTime, tripTimeRange } from './assignedTripPlanning.js'

export function balanceTripLoads(trips, points, capacityKg, options, isViolation) {
  const capacity = Number(capacityKg), rate = Number(options.targetRate) / 100
  if (!(capacity > 0) || !Number.isFinite(capacity)) throw new Error('请先设置有效的额定载重。')
  if (!(rate > 0 && rate <= 1)) throw new Error('目标装载率应大于 0 且不超过 100%。')
  const geographyFirst = options.preference !== 'LOAD'
  const mode = options.mode || 'FRONT'
  if (!['FRONT', 'AVERAGE', 'CUSTOM'].includes(mode)) throw new Error('请选择有效的装载模式。')
  trips.forEach(trip => { if (trip.timeBegin || trip.timeEnd) tripTimeRange(trip) })
  const indices = trips.map(trip => [...trip.indices])
  const used = new Set(indices.flat())
  for (const index of used) {
    const value = points[index]?.estimatedWeightKg
    if (value == null || value === '' || !Number.isFinite(Number(value)) || Number(value) < 0) {
      throw new Error(`「${points[index]?.facilityName || index}」重量未知或无效，无法按重量调整。`)
    }
  }
  const weight = index => Number(points[index].estimatedWeightKg)
  const loads = indices.map(items => items.reduce((sum, index) => sum + weight(index), 0))
  const beforeLoads = [...loads], total = loads.reduce((sum, value) => sum + value, 0)
  const ceiling = capacity * rate
  let remaining = total
  const targets = trips.map(trip => {
    if (mode === 'AVERAGE') return Math.min(ceiling, total / trips.length)
    if (mode === 'CUSTOM') {
      const value = Number(trip.targetLoadKg)
      if (trip.targetLoadKg === '' || trip.targetLoadKg == null || !Number.isFinite(value) || value < 0 || value > capacity)
        throw new Error('请为每趟填写 0 至额定载重之间的目标重量。')
      return value
    }
    const value = Math.min(ceiling, remaining)
    remaining -= value
    return value
  })
  const occurrences = new Map()
  indices.flat().forEach(index => occurrences.set(index, (occurrences.get(index) || 0) + 1))
  const movable = (index, from) => !(trips[from].lockedIndices || []).includes(index) && occurrences.get(index) === 1
  const allowed = new Map([...used].map(index => {
    const point = points[index]
    const restricted = ['allowTimeBegin', 'allowTimeEnd', 'barredTimeBegin', 'barredTimeEnd'].some(key => point[key])
    const choices = trips.map(trip => {
      if (trip.acceptsInsertions === false) return false
      if (!restricted) return true
      if (!trip.timeBegin || !trip.timeEnd) return false
      return assignPointsByTripTime([{ ...trip, indices: [], lockedIndices: [] }], [point], isViolation).assignedCount > 0
    })
    const earliest = choices.indexOf(true)
    return [index, choices.map((possible, tripIndex) => possible && (!restricted || tripIndex === earliest))]
  }))
  const score = values => values.reduce((sum, value, i) => sum + ((value - targets[i]) / capacity) ** 2 *
    (mode === 'FRONT' ? trips.length - i : 1), 0)
  const overload = values => values.reduce((sum, value) => sum + Math.max(0, value - capacity), 0)
  const validCoordinate = p => p && p.longitude != null && p.longitude !== '' && p.latitude != null && p.latitude !== ''
    && Number.isFinite(Number(p.longitude)) && Number.isFinite(Number(p.latitude))
    && Math.abs(Number(p.longitude)) <= 180 && Math.abs(Number(p.latitude)) <= 90
  const distance = (a, b) => {
    if (!a || !b) return 0
    const rad = Math.PI / 180
    const h = Math.sin((a.latitude - b.latitude) * rad / 2) ** 2 + Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad)
      * Math.sin((a.longitude - b.longitude) * rad / 2) ** 2
    return 12742000 * Math.asin(Math.sqrt(Math.min(1, h)))
  }
  const moves = []
  let limited = false
  let geographyBlocked = false
  for (let iteration = 0; iteration < 500; iteration++) {
    const baseScore = score(loads), baseOverload = overload(loads)
    const centers = indices.map(items => {
      const coordinates = items.map(i => points[i]).filter(validCoordinate)
      return coordinates.length ? { longitude: coordinates.reduce((sum, p) => sum + Number(p.longitude), 0) / coordinates.length,
        latitude: coordinates.reduce((sum, p) => sum + Number(p.latitude), 0) / coordinates.length } : null
    })
    const localScales = indices.map(items => {
      const valid = items.filter(i => validCoordinate(points[i]))
      const nearest = valid.map(i => Math.min(...valid.filter(j => j !== i).map(j => distance(points[i], points[j])))).filter(Number.isFinite).sort((a, b) => a - b)
      return nearest.length ? Math.max(50, nearest[Math.floor(nearest.length / 2)]) : 50
    })
    const radii = indices.map((items, i) => Math.max(0, ...items.filter(j => validCoordinate(points[j])).map(j => distance(points[j], centers[i]))))
    const boundaryCost = (from, to, moving, returning) => {
      const retained = indices[from].filter(i => !moving.includes(i) && validCoordinate(points[i]))
      const receiving = indices[to].filter(i => !returning.includes(i) && validCoordinate(points[i]))
      if (!receiving.length) return null // No geographic basis: let the user seed this trip first.
      const scale = Math.max(localScales[from], localScales[to])
      let cost = 0
      for (const index of moving) {
        const toDistance = Math.min(...receiving.map(j => distance(points[index], points[j])))
        const ownDistance = retained.length ? Math.min(...retained.map(j => distance(points[index], points[j]))) : 0
        const expansion = Math.max(0, distance(points[index], centers[to]) - radii[to])
        if (toDistance > Math.max(ownDistance * 1.5, scale * 1.5) || expansion > scale * 1.5) return null
        cost += (toDistance + expansion) / scale
      }
      if (moving.length > 1 && distance(points[moving[0]], points[moving[1]]) > scale * 1.5) return null
      return cost / moving.length
    }
    let best
    const consider = (from, to, outgoing, incoming = []) => {
      const delta = outgoing.reduce((sum, i) => sum + weight(i), 0) - incoming.reduce((sum, i) => sum + weight(i), 0)
      if (delta <= 0) return
      const next = [...loads]; next[from] -= delta; next[to] += delta
      // Never create or increase overload in either participating trip.
      if (next[to] > capacity + 1e-6 || next[from] > Math.max(capacity, loads[from]) + 1e-6) return
      const nextOverload = overload(next), nextScore = score(next)
      if (nextOverload > baseOverload + 1e-6 || (Math.abs(nextOverload - baseOverload) < 1e-6 && nextScore >= baseScore - 1e-9)) return
      if (geographyFirst && baseOverload <= 1e-6 && loads.every((v, i) => Math.abs(v - targets[i]) <= capacity * 0.05)) return
      let boundary = 0
      if (geographyFirst) {
        const outward = boundaryCost(from, to, outgoing, incoming)
        const inward = incoming.length ? boundaryCost(to, from, incoming, outgoing) : 0
        if (outward == null || inward == null) { geographyBlocked = true; return }
        boundary = outward + inward
      }
      const geo = outgoing.reduce((sum, i) => sum + distance(points[i], centers[to]) - distance(points[i], centers[from]), 0)
        + incoming.reduce((sum, i) => sum + distance(points[i], centers[from]) - distance(points[i], centers[to]), 0)
      // Geographic mode filters cross-region moves and ranks boundary proximity before load gain.
      const improvement = baseScore - nextScore
      const betterWithinLoad = geographyFirst
        ? boundary < (best?.boundary ?? Infinity) - 1e-6 || (Math.abs(boundary - (best?.boundary ?? Infinity)) < 1e-6 && improvement > best.improvement)
        : improvement > (best?.improvement ?? -Infinity) + 0.0025 || (Math.abs(improvement - (best?.improvement ?? -Infinity)) <= 0.0025 && geo < best.geo)
      if (!best || nextOverload < best.overload - 1e-6 || (Math.abs(nextOverload - best.overload) < 1e-6 && betterWithinLoad))
        best = { from, to, outgoing, incoming, next, overload: nextOverload, improvement, geo, boundary }
    }
    for (let from = 0; from < trips.length; from++) {
      for (let to = 0; to < trips.length; to++) {
        if (from === to) continue
        const outgoing = indices[from].filter(i => movable(i, from) && allowed.get(i)[to] && validCoordinate(points[i]))
        const incoming = indices[to].filter(i => movable(i, to) && allowed.get(i)[from] && validCoordinate(points[i]))
        outgoing.forEach(i => {
          consider(from, to, [i])
          incoming.forEach(j => consider(from, to, [i], [j]))
        })
        // Try nearby pairs as small blocks when indivisible single points cannot improve the result.
        outgoing.forEach((i, position) => outgoing.slice(position + 1).sort((a, b) => distance(points[i], points[a]) - distance(points[i], points[b]))
          .slice(0, 4).forEach(j => consider(from, to, [i, j])))
      }
    }
    if (!best) break
    const { from, to, outgoing, incoming } = best
    indices[from] = indices[from].filter(i => !outgoing.includes(i)).concat(incoming)
    indices[to] = indices[to].filter(i => !incoming.includes(i)).concat(outgoing)
    loads.splice(0, loads.length, ...best.next)
    moves.push({ from, to, outgoing, incoming })
    if (iteration === 499) limited = true
  }
  const warnings = []
  if (total > trips.length * capacity) warnings.push('总重量超过全部趟次的总容量，请增加趟次或调整任务。')
  if (total > trips.length * ceiling && mode !== 'CUSTOM') warnings.push('总重量超过目标装载率对应的总容量。')
  if (mode === 'CUSTOM' && Math.abs(targets.reduce((sum, v) => sum + v, 0) - total) > 1) warnings.push('自定义目标合计与已分组总重量不一致。')
  if (loads.some((v, i) => Math.abs(v - targets[i]) > capacity * 0.05))
    warnings.push('部分趟次距目标超过额定载重的 5%；点位不可拆分，或受锁定、最早可收趟次、时间、容量、坐标及局部调整范围限制，请人工核对。')
  if (loads.some(v => v > capacity + 1e-6)) warnings.push('仍有超载趟次，当前可行转移无法完全消除超载。')
  if (geographyFirst && geographyBlocked) warnings.push('地理集中优先：已拒绝跨区、远端片区及明显扩大覆盖范围的转移；可能保留重量差额或超载，请调整趟次或人工分配。空趟需要先分配种子点。')
  if (limited) warnings.push('达到本次 500 步调整上限，可再次调整或人工核对。')
  return { indices, beforeLoads, loads, targets, moves, warnings }
}
