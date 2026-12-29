import test from 'node:test'
import assert from 'node:assert/strict'
import {guide, locate, loopScore, loopStops, meters, offset, parseRoute, planLoop, pointAt} from '../public/walk/route.js'

const origin = [123.4315, 41.8057]
const near = (actual, expected, tolerance = 1) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} ≉ ${expected}`)

function response(points, snap = 5) {
  return {
    code: 'Ok',
    waypoints: points.map(location => ({location, distance: snap})),
    routes: [{legs: points.slice(1).map((to, i) => {
      const from = points[i], corner = [to[0], from[1]]
      return {duration: 100, steps: [
        {name: '', geometry: {coordinates: [from, corner]}, maneuver: {type: 'depart', modifier: 'left'}},
        {name: '市府大路', geometry: {coordinates: [corner, to]}, maneuver: {type: 'turn', modifier: 'right'}},
        {name: '', geometry: {coordinates: [to, to]}, maneuver: {type: 'arrive'}}
      ]}
    })}]
  }
}

test('三个测试点围成一圈，间距足够区分', () => {
  const stops = loopStops(origin, 30, 95)
  const loop = [origin, ...stops, origin]
  for (let i = 1; i < loop.length; i++) near(meters(loop[i - 1], loop[i]), 95 * Math.SQRT2)
})

test('解析分段路径并给出下一个转弯', () => {
  const to = offset(offset(origin, 90, 100), 0, 60)
  const [leg] = parseRoute(response([origin, to])).legs
  near(leg.meters, 160)
  assert.equal(leg.path.length, 3)
  const first = guide(leg, 20)
  assert.equal(first.text, '右转进入市府大路')
  near(first.meters, 80)
  assert.equal(guide(leg, 110).text, '到达本站')
  near(guide(leg, 110).meters, 50)
})

test('原路折返时沿用已有进度，不跳回去程', () => {
  const far = offset(origin, 90, 200)
  const path = [origin, far, origin]
  const here = offset(origin, 90, 50)
  near(locate(path, here, 40).along, 50)
  near(locate(path, here, 340).along, 350)
  near(locate(path, offset(here, 0, 60), 0).off, 60)
  near(meters(pointAt(path, 350), here), 0)
})

test('排除吸附过远、站距过短的环线', () => {
  const points = [origin, ...loopStops(origin, 0, 95), origin]
  assert.notEqual(loopScore(parseRoute(response(points))), null)
  assert.equal(loopScore(parseRoute(response(points, 90))), null)
  assert.equal(loopScore(parseRoute(response([origin, ...loopStops(origin, 0, 20), origin]))), null)
})

test('首个方向不合适时换方向，连续失败时停止请求', async () => {
  let calls = 0
  const plan = await planLoop(origin, {pause: 0, request: async points => parseRoute(response(points, ++calls === 1 ? 90 : 5))})
  assert.equal(calls, 2)
  assert.equal(plan.legs.length, 4)
  calls = 0
  await assert.rejects(planLoop(origin, {pause: 0, request: async () => { calls++; throw Error('断网') }}), /断网/)
  assert.equal(calls, 2)
})
