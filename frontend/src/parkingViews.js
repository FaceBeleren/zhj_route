import { clockMinutes, parkingDay } from './parkingTimeline.js'
export function parkingViewDay(event, parameters = {}) {
  const start = clockMinutes(parameters.dailyStart), end = clockMinutes(parameters.dailyEnd)
  const anchor = start != null && end != null && start > end ? start : 0
  return parkingDay(Number(event.startTime) - anchor * 60000)
}
export function parkingEventKey(e) {
  return e.eventId || [e.carCode, e.startTime, e.endTime, e.longitude, e.latitude].join('|')
}
export function parkingViewEvents(result) {
  if (!result) return []
  const owners = new Map()
  for (const g of result.groups || []) for (const e of g.events || []) owners.set(parkingEventKey(e),g.id)
  const unique = new Map()
  const source = result.events || (result.groups || []).flatMap(g=>g.events || [])
  for (const e of source) {
    const key = parkingEventKey(e), owner = owners.get(key)
    unique.set(key,{...e,eventId:key,hotspotId:e.hotspotId || owner || '',hotspotVisible:e.hotspotVisible ?? !!owner})
  }
  return [...unique.values()].sort((a,b)=>a.startTime-b.startTime || a.eventId.localeCompare(b.eventId))
}
export function parkingDateRows(events, parameters = {}) {
  const days = new Map()
  if (parameters.startDate && parameters.endDate) {
    const last = Date.parse(parameters.endDate+'T00:00:00Z')
    for (let d=Date.parse(parameters.startDate+'T00:00:00Z'),n=0;d<=last && n<63;d+=86400000,n++) days.set(new Date(d).toISOString().slice(0,10),[])
  }
  for (const e of events) {
    const day=parkingViewDay(e,parameters)
    if(!days.has(day))days.set(day,[])
    days.get(day).push(e)
  }
  return [...days].sort(([a],[b])=>a.localeCompare(b)).map(([day,items])=>({
    day,events:items,count:items.length,
    hotspotCount:new Set(items.filter(e=>e.hotspotVisible).map(e=>e.hotspotId)).size,
    hiddenCount:items.filter(e=>!e.hotspotVisible).length,
    totalMinutes:items.reduce((sum,e)=>sum+(e.endTime-e.startTime)/60000,0),
    cars:[...new Set(items.map(e=>e.carCode))].sort()
  }))
}
