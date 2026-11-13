import { singleTripTimeline } from './singleTripTimeWindow.js'

const roadSources = new Set(['OD_CACHE', 'OD_PRELOAD', 'BAIDU_ONLINE', 'SAME_POINT'])

export async function calculateManualTrips(trips, config) {
  const { start, terminal, returnLeg, unloadMinutes, resolveRoad, isViolation } = config
  const legs = []
  let cursor = config.startMinutes

  for (const trip of trips) {
    const no = legs.length + 1
    const departure = no === 1 ? start : { ...terminal, operationDurationMinutes: 0 }
    const points = [
      { ...departure, role: 'START' },
      ...trip,
      { ...terminal, role: 'END', operationDurationMinutes: no === trips.length ? terminal.operationDurationMinutes : unloadMinutes }
    ].map((point, index) => ({ ...point, order: index + 1, orderNum: index + 1 }))

    config.onProgress(no)
    const { segments } = await resolveRoad(points)
    if (segments?.length !== points.length - 1 || segments.some(segment =>
      !roadSources.has(segment.pathSource) || (segment.path || []).length < 2 ||
      segment.distance == null || !Number.isFinite(Number(segment.distance)) || Number(segment.distance) < 0 ||
      segment.durationMinutes == null || !Number.isFinite(Number(segment.durationMinutes)) || Number(segment.durationMinutes) < 0
    )) throw new Error(`第${no}趟道路数据不完整，请检查 OD 缓存后重试。`)

    const timeline = singleTripTimeline({ points, segments }, {}, cursor, isViolation, undefined, false)
    cursor = timeline.endMinutes
    legs.push({ ...timeline.legs[0], no })
  }

  // The last processing plant and initial parking lot are fixed in this trial.
  if (returnLeg) legs.push({ ...returnLeg, no: legs.length + 1 })
  return legs
}
