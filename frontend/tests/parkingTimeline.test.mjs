import test from 'node:test'
import assert from 'node:assert/strict'
import { buildParkingTimeline, timelineTick } from '../src/parkingTimeline.js'
const t=value=>Date.parse(value+'+08:00')
const event=(start,end,car='A',originalStart=start,originalEnd=end)=>({carCode:car,startTime:t(start),endTime:t(end),originalStartTime:t(originalStart),originalEndTime:t(originalEnd)})
test('separates overlapping vehicles and preserves arrival/departure with clipped segments',()=>{
 const result=buildParkingTimeline([
  event('2026-12-01T02:00','2026-12-01T02:10','A','2026-12-01T01:58','2026-12-01T02:12'),
  event('2026-12-01T02:05','2026-12-01T02:15','B')
 ])
 assert.equal(result.rows.length,1)
 assert.equal(result.rows[0].bars[0].start,118)
 assert.equal(result.rows[0].bars[0].segments[0].start,120)
 assert.equal(result.rows[0].bars[1].lane,1)
 assert.ok(result.axisStart<=118 && result.axisEnd>=135)
})
test('overnight fragments share shift date and one original bar',()=>{
 const a=event('2026-12-01T23:50','2026-12-02T00:00','A','2026-12-01T23:50','2026-12-02T00:10')
 const b=event('2026-12-02T00:00','2026-12-02T00:10','A','2026-12-01T23:50','2026-12-02T00:10')
 const result=buildParkingTimeline([a,b],{dailyStart:'22:00',dailyEnd:'06:00'},true)
 assert.equal(result.rows.length,1)
 assert.equal(result.rows[0].day,'2026-12-01')
 assert.equal(result.rows[0].bars.length,1)
 assert.equal(result.rows[0].bars[0].segments.length,2)
 assert.equal(result.rows[0].bars[0].end,1450)
 assert.equal(timelineTick(1500),'次日 01:00')
})
test('legacy records fall back without inventing original arrival time',()=>{
 const e=event('2026-12-01T08:00','2026-12-01T08:05');delete e.originalStartTime;delete e.originalEndTime
 const result=buildParkingTimeline([e])
 assert.equal(result.legacy,true)
 assert.equal(result.rows[0].bars[0].originalStart,e.startTime)
 assert.ok(result.axisEnd-result.axisStart>=120)
})
