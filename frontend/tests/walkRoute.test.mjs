import test from 'node:test'
import assert from 'node:assert/strict'
import {buildLeg, guide, locate, loopScore, loopStops, meters, offset, planLoop, pointAt, toBaidu, walkThrough} from '../public/walk/route.js'

const origin = [123.4430, 41.8135]
const near = (actual, expected, tolerance = 1) => assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} ≉ ${expected}`)

// 模拟百度返回：先东西向，再南北向，拐点坐标会重复出现
function answer(from, to) {
  const corner = [to[0], from[1]]
  return {path: [from, corner, corner, to], steps: [
    {at: from, text: '从起点向正东方向出发,走100米,右转进入惠工街'},
    {at: corner, text: '沿惠工街走60米,到达终点'}
  ]}
}
const search = async (from, to) => answer(from, to)
const loop = radius => [origin, ...loopStops(origin, 0, radius), origin]

test('WGS-84 转百度坐标，偏移量在合理范围', () => {
  // 天安门附近的常用对照值
  const [lng, lat] = toBaidu([116.391265, 39.907339])
  near(lng, 116.4038, .0003)
  near(lat, 39.9150, .0003)
  assert.deepEqual(toBaidu([0, 0]), [0, 0])
})

test('三个测试点围成一圈，间距足够区分', () => {
  const points = loop(95)
  for (let i = 1; i < points.length; i++) near(meters(points[i - 1], points[i]), 95 * Math.SQRT2)
})

test('百度的转弯说明对应到下一步的起点', () => {
  const leg = buildLeg(answer(origin, offset(offset(origin, 90, 100), 0, 60)))
  near(leg.meters, 160)
  assert.equal(leg.path.length, 3)
  const first = guide(leg, 20)
  assert.deepEqual([first.arrow, first.text], ['↱', '右转进入惠工街'])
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

test('下一段从上一段实际到达的位置出发', async () => {
  const starts = []
  const plan = await walkThrough(loop(95), async (from, to) => {
    starts.push(from)
    return answer(from, offset(to, 0, 10))
  })
  assert.deepEqual(starts.slice(1), plan.stops.slice(1, -1))
  near(plan.snaps[1], 10)
})

test('排除吸附过远、站距过短的环线', async () => {
  assert.notEqual(loopScore(await walkThrough(loop(95), search)), null)
  assert.equal(loopScore(await walkThrough(loop(20), search)), null)
  let calls = 0
  const far = await walkThrough(loop(95), async (from, to) => { calls++; return answer(from, offset(to, 0, 90)) })
  assert.equal(loopScore(far), null)
  assert.equal(calls, 1)
})

test('首个方向不合适时换方向，连续失败时停止请求', async () => {
  let calls = 0
  const plan = await planLoop(origin, {pause: 0, search: async (from, to) => answer(from, ++calls === 1 ? offset(to, 0, 90) : to)})
  assert.equal(plan.legs.length, 4)
  assert.equal(calls, 5)
  calls = 0
  await assert.rejects(planLoop(origin, {pause: 0, search: async () => { calls++; throw Error('断网') }}), /断网/)
  assert.equal(calls, 3)
})

test('回程偏离起点和中途断开均不能作为环线', async () => {
  const far = await walkThrough(loop(95), async (from,to)=>answer(from,to===origin?offset(to,0,150):to))
  assert.equal(loopScore(far),null)
  const broken = await walkThrough(loop(95), async (from,to)=>answer(offset(from,90,50),to))
  assert.equal(loopScore(broken),null)
})

test('自选点数另加一站返回起点，取消后停止请求', async () => {
  for (const count of [2,3,5]) {
    const plan = await planLoop(origin,{count,length:500,search,pause:0})
    assert.equal(plan.legs.length,count+1)
    near(meters(plan.stops.at(-1),origin),0)
  }
  await assert.rejects(planLoop(origin,{active:()=>false,search}),/已取消/)
})
