// 步行测试路线：全部使用百度 BD-09 坐标 [经度, 纬度]，手机的 WGS-84 定位先转换再使用。
const RAD = Math.PI / 180

// WGS-84 近似换算到 BD-09，与 driver.html 使用同一套公式
export function toBaidu([lng, lat]) {
  if (lng < 72 || lng > 138 || lat < 1 || lat > 56) return [lng, lat]
  const {sin, cos, PI, sqrt, abs, atan2, hypot} = Math
  const x = lng - 105, y = lat - 35, r = lat * RAD
  const wave = (a, b, t) => 2 / 3 * (a * sin(t * PI) + b * sin(t * PI / 3))
  const common = 2 / 3 * (20 * sin(6 * x * PI) + 20 * sin(2 * x * PI))
  const dy = -100 + 2 * x + 3 * y + .2 * y * y + .1 * x * y + .2 * sqrt(abs(x)) + common + wave(20, 40, y)
    + 2 / 3 * (160 * sin(y * PI / 12) + 320 * sin(y * PI / 30))
  const dx = 300 + x + 2 * y + .1 * x * x + .1 * x * y + .1 * sqrt(abs(x)) + common + wave(20, 40, x)
    + 2 / 3 * (150 * sin(x * PI / 12) + 300 * sin(x * PI / 30))
  const e = .006693421622965943, m = 1 - e * sin(r) ** 2
  const a = lng + dx * 180 * sqrt(m) / (6378245 * cos(r) * PI)
  const b = lat + dy * 180 * m ** 1.5 / (6378245 * (1 - e) * PI)
  const z = hypot(a, b) + .00002 * sin(b * PI * 3000 / 180), theta = atan2(b, a) + .000003 * cos(a * PI * 3000 / 180)
  return [z * cos(theta) + .0065, z * sin(theta) + .006]
}

export function meters(a, b) {
  const x = (b[0] - a[0]) * 111320 * Math.cos((a[1] + b[1]) / 2 * RAD)
  const y = (b[1] - a[1]) * 111320
  return Math.hypot(x, y)
}

export function offset([lng, lat], bearing, distance) {
  return [
    lng + Math.sin(bearing * RAD) * distance / (111320 * Math.cos(lat * RAD)),
    lat + Math.cos(bearing * RAD) * distance / 111320
  ]
}

// 三个点和起点落在同一个圆上，走一圈正好回来。
export function loopStops(origin, bearing, radius, count = 3) {
  const center = offset(origin, bearing, radius)
  return Array.from({length:count}, (_, i) => offset(center, bearing - 180 + 360 * (i + 1) / (count + 1), radius))
}

// 百度每一步的说明写在该步末尾，例如“走60米,右转进入惠工街”，转弯点是下一步的起点。
export function buildLeg({path: raw, steps: rawSteps}) {
  const path = [], ends = []
  let total = 0
  for (const p of raw) {
    const last = path.at(-1)
    if (last && last[0] === p[0] && last[1] === p[1]) continue
    if (last) total += meters(last, p)
    path.push(p); ends.push(total)
  }
  const steps = []
  let cursor = 0
  for (let i = 1; i < rawSteps.length; i++) {
    let hit = cursor
    while (hit < path.length && meters(path[hit], rawSteps[i].at) > 1) hit++
    if (hit === path.length) continue
    cursor = hit
    steps.push({at: ends[hit], text: rawSteps[i - 1].text.split(/[,，]/).at(-1).trim()})
  }
  return {path, steps, meters: total}
}

// 逐段查询；下一段从上一段实际到达的路边位置出发。
export async function walkThrough(points, search) {
  const legs = [], stops = [points[0]], snaps = [0]
  for (const [i, to] of points.slice(1).entries()) {
    const leg = buildLeg(await search(stops.at(-1), to))
    const end = leg.path.at(-1)
    if (!end || leg.path.length < 2) throw Error('百度没有返回步行路线')
    legs.push(leg); stops.push(end); snaps.push(meters(to, end))
    if (snaps.at(-1) > 70 && i < points.length - 2) return {legs, stops, snaps, rejected: true}
  }
  return {legs, stops, snaps}
}

// 返回 null 表示不适合步行测试；数值越小越合适。
export function loopScore(plan, target = 750, radius = 30) {
  if (plan.rejected || plan.snaps.at(-1) > 30) return null
  const unique = plan.stops.slice(0, -1)
  if (unique.some((a, i) => unique.slice(i + 1).some(b => meters(a, b) < radius * 2 + 5))) return null
  if (plan.legs.some((leg, i) => meters(leg.path[0], plan.stops[i]) > 30)) return null
  const total = plan.legs.reduce((sum, leg) => sum + leg.meters, 0)
  const snaps = plan.snaps.slice(1, -1)
  if (snaps.some(d => d > 70) || plan.legs.some(leg => leg.meters < 80 || leg.path.length < 2)) return null
  if (total < Math.max(300, target * .45) || total > Math.min(1800, target * 2.15)) return null
  return Math.abs(total - target) + snaps.reduce((sum, d) => sum + d, 0)
}

export async function planLoop(origin, {bearing = 0, search, pause = 300, length = 750, count = 3, radius: arrival = 30, active = () => true}) {
  let best = null
  let failure = null
  let failures = 0
  const tries = [[0, 95], [120, 95], [240, 95], [60, 130], [180, 130], [300, 65]]
  for (const [i, [turn, radius]] of tries.entries()) {
    if (i) await new Promise(resolve => setTimeout(resolve, pause))
    try {
      const candidate = Math.max(radius * length / 750, 45 / Math.sin(Math.PI / (count + 1)))
      const plan = await walkThrough([origin, ...loopStops(origin, bearing + turn, candidate, count), origin], (a,b) => {
        if (!active()) throw Error('已取消')
        return search(a,b)
      })
      const score = loopScore(plan, length, arrival)
      if (score !== null && (!best || score < best.score)) best = {score, plan}
      if (best?.score < 400) break
    } catch (error) {
      if (!active()) throw error
      failure = error
      if (++failures === 3) break
    }
  }
  if (best) return best.plan
  throw failure || Error('附近没找到合适的步行环线，换个开阔的位置再试')
}

// 路径可能原路折返，距离接近时优先沿用上一次的进度。
export function locate(path, point, previous = 0) {
  const scale = 111320 * Math.cos(point[1] * RAD)
  const found = []
  let along = 0
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = [(path[i - 1][0] - point[0]) * scale, (path[i - 1][1] - point[1]) * 111320]
    const [bx, by] = [(path[i][0] - point[0]) * scale, (path[i][1] - point[1]) * 111320]
    const length = Math.hypot(bx - ax, by - ay)
    const t = length ? Math.max(0, Math.min(1, -(ax * (bx - ax) + ay * (by - ay)) / length ** 2)) : 0
    found.push({off: Math.hypot(ax + t * (bx - ax), ay + t * (by - ay)), along: along + t * length})
    along += length
  }
  const nearest = Math.min(...found.map(f => f.off))
  return found.filter(f => f.off <= nearest + 8)
    .sort((a, b) => Math.abs(a.along - previous) - Math.abs(b.along - previous))[0]
}

export function pointAt(path, distance) {
  for (let i = 1; i < path.length; i++) {
    const length = meters(path[i - 1], path[i])
    if (distance < length) return path[i - 1].map((v, k) => v + (path[i][k] - v) * distance / length)
    distance -= length
  }
  return path.at(-1)
}

const ARROWS = [[/掉头|向后/, '↶'], [/左前方/, '↖'], [/右前方/, '↗'], [/左/, '↰'], [/右/, '↱']]

export function guide(leg, along) {
  const step = leg.steps.find(s => s.at > along + 4)
  if (!step) return {arrow: '↑', text: '到达本站', meters: Math.max(0, leg.meters - along)}
  return {arrow: ARROWS.find(([pattern]) => pattern.test(step.text))?.[1] || '↑', text: step.text, meters: step.at - along}
}
