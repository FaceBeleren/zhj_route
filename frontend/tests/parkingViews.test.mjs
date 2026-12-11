import test from 'node:test'
import assert from 'node:assert/strict'
import { parkingViewEvents, parkingDateRows, parkingViewDay } from '../src/parkingViews.js'
import { buildParkingTimeline } from '../src/parkingTimeline.js'
const t=v=>Date.parse(v+'+08:00')
const event=(id,start,end,extra={})=>({eventId:id,carCode:'A',startTime:t(start),endTime:t(end),longitude:118,latitude:36.8,...extra})
test('date view preserves unqualified events, chronological order and empty dates',()=>{
 const a=event('a','2026-12-01T08:00','2026-12-01T08:10',{hotspotId:'P1',hotspotVisible:true})
 const b=event('b','2026-12-01T07:00','2026-12-01T07:05',{hotspotId:'U1',hotspotVisible:false})
 const events=parkingViewEvents({events:[a,b,a],groups:[{id:'P1',events:[a]}]})
 assert.deepEqual(events.map(e=>e.eventId),['b','a'])
 const rows=parkingDateRows(events,{startDate:'2026-12-01',endDate:'2026-12-02'})
 assert.equal(rows[0].count,2);assert.equal(rows[0].hotspotCount,1);assert.equal(rows[0].hiddenCount,1)
 assert.equal(rows[0].totalMinutes,15);assert.equal(rows[1].count,0)
 const chart=buildParkingTimeline(events,{},false,{rowMode:'hotspot',selectedDate:'2026-12-01'})
 assert.deepEqual(chart.rows.map(r=>r.label),['未达热点门槛','P1'])
 assert.equal(chart.rows[1].hotspotId,'P1');assert.equal(chart.rows[0].hotspotId,'')
})
test('overnight date drilldown uses same shift date as hotspot timeline',()=>{
 const e=event('night','2026-12-02T02:00','2026-12-02T02:10',{hotspotId:'P1',hotspotVisible:true})
 const p={dailyStart:'22:00',dailyEnd:'06:00'}
 assert.equal(parkingViewDay(e,p),'2026-12-01')
 const hotspot=buildParkingTimeline([e],p),daily=buildParkingTimeline([e],p,false,{rowMode:'hotspot',selectedDate:'2026-12-01'})
 assert.equal(hotspot.rows[0].day,'2026-12-01')
 assert.equal(daily.rows[0].bars[0].start,1560)
})
test('old results recover visible hotspot membership without claiming unqualified records',()=>{
 const e=event('old','2026-12-01T08:00','2026-12-01T08:05')
 const events=parkingViewEvents({groups:[{id:'P2',events:[e]}]})
 assert.equal(events[0].hotspotId,'P2');assert.equal(events[0].hotspotVisible,true)
})

test('excluded stops have their own timeline row without a hotspot link',()=>{
 const a=event('a','2026-12-01T08:00','2026-12-01T08:02',{excludedReason:'停车时长不足'})
 const b=event('b','2026-12-01T08:10','2026-12-01T08:20',{hotspotId:'U1'})
 const chart=buildParkingTimeline([a,b],{},false,{rowMode:'hotspot',selectedDate:'2026-12-01'})
 assert.deepEqual(chart.rows.map(row=>row.label),['未计入停车','未达热点门槛'])
 assert.equal(chart.rows[0].hotspotId,'')
 assert.equal(chart.rows[0].bars[0].excludedReason,'停车时长不足')
})
