const MINUTE = 60000
export const parkingDay = time => new Date(time + 8 * 3600000).toISOString().slice(0, 10)
export function clockMinutes(value) {
  const match = /^(\d{1,2}):(\d{2})/.exec(value || '')
  return match ? Number(match[1]) * 60 + Number(match[2]) : null
}
export function timelineTick(minutes) {
  const day = Math.floor(minutes / 1440)
  const clock = ((Math.round(minutes) % 1440) + 1440) % 1440
  return (day > 0 ? '次日 ' : day < 0 ? '前日 ' : '') + String(Math.floor(clock / 60)).padStart(2, '0') + ':' + String(clock % 60).padStart(2, '0')
}
export function buildParkingTimeline(events, parameters = {}, fullRange = false, options = {}) {
  const start = clockMinutes(parameters.dailyStart), end = clockMinutes(parameters.dailyEnd)
  const overnight = start != null && end != null && start > end
  const anchor = overnight ? start : 0
  const rowMode = options.rowMode || 'date'
  const grouped = new Map()
  for (const [index, event] of events.entries()) {
    const a = Number(event.startTime), b = Number(event.endTime)
    if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) continue
    const day = parkingDay(a - anchor * MINUTE)
    const midnight = Date.parse((rowMode === 'hotspot' ? options.selectedDate || day : day) + 'T00:00:00+08:00')
    const rowKey = rowMode === 'hotspot' ? (event.excludedReason ? '_excluded' : event.hotspotVisible && event.hotspotId ? event.hotspotId : '_unqualified') : day
    const hasOriginal = Number(event.originalStartTime) > 0 && Number(event.originalEndTime) > Number(event.originalStartTime)
    const originalStart = hasOriginal ? Number(event.originalStartTime) : a
    const originalEnd = hasOriginal ? Number(event.originalEndTime) : b
    const row = grouped.get(rowKey) || new Map()
    const key = event.carCode + '|' + originalStart + '|' + originalEnd
    let bar = row.get(key)
    if (!bar) {
      bar = { key, day, carCode: event.carCode, start: (originalStart - midnight) / MINUTE, end: (originalEnd - midnight) / MINUTE, originalStart, originalEnd, hasOriginal, segments: [], index }
      bar.excludedReason = event.excludedReason
      row.set(key, bar)
    }
    bar.segments.push({ start: (a - midnight) / MINUTE, end: (b - midnight) / MINUTE, index })
    grouped.set(rowKey, row)
  }
  let offset = 0
  const rows = [...grouped].sort(([a], [b]) => rowMode === 'hotspot' ? 0 : a.localeCompare(b)).map(([key, items]) => {
    const bars = [...items.values()].sort((a, b) => a.start - b.start || a.carCode.localeCompare(b.carCode))
    const lanes = []
    for (const bar of bars) {
      let lane = lanes.findIndex(last => last <= bar.start)
      if (lane < 0) lane = lanes.length
      lanes[lane] = bar.end
      bar.lane = lane
    }
    const height = Math.max(40, lanes.length * 25 + 14)
    const row = { day: rowMode === 'hotspot' ? options.selectedDate : key, key, label: rowMode === 'hotspot' ? (key === '_excluded' ? '未计入停车' : key === '_unqualified' ? '未达热点门槛' : key) : key, hotspotId: rowMode === 'hotspot' && !key.startsWith('_') ? key : '', bars, y: offset, height }
    offset += height
    return row
  })
  const bars = rows.flatMap(row => row.bars)
  const min = bars.length ? Math.min(...bars.map(b => b.start)) : 0
  const max = bars.length ? Math.max(...bars.map(b => b.end)) : 1440
  let axisStart, axisEnd
  if (fullRange) {
    axisStart = Math.min(anchor, Math.floor(min / 60) * 60)
    axisEnd = Math.max(anchor + 1440, Math.ceil(max / 60) * 60)
  } else {
    axisStart = Math.floor((min - 15) / 30) * 30
    axisEnd = Math.ceil((max + 15) / 30) * 30
    if (axisEnd - axisStart < 120) {
      const middle = (axisStart + axisEnd) / 2
      axisStart = Math.floor((middle - 60) / 30) * 30
      axisEnd = axisStart + 120
    }
    if (min >= anchor && max <= anchor + 1440) {
      axisStart = Math.max(anchor, axisStart)
      axisEnd = Math.min(anchor + 1440, Math.max(axisStart + 120, axisEnd))
      axisStart = Math.min(axisStart, axisEnd - 120)
    }
  }
  const step = [15, 30, 60, 120, 180, 240, 360, 720].find(n => (axisEnd - axisStart) / n <= 10) || 1440
  const ticks = []
  for (let value = Math.ceil(axisStart / step) * step; value <= axisEnd; value += step) ticks.push({ value, label: timelineTick(value) })
  return { rows, height: offset, axisStart, axisEnd, ticks, overnight, legacy: bars.some(b => !b.hasOriginal) }
}
