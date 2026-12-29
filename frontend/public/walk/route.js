// 步行测试路线：全部使用 WGS-84 坐标 [经度, 纬度]，与 iPhone 定位和 OSM 底图一致。
const SERVICE = 'https://routing.openstreetmap.de/routed-foot/route/v1/foot/'
const RAD = Math.PI / 180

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
export function loopStops(origin, bearing, radius) {
  const center = offset(origin, bearing, radius)
  return [-90, 0, 90].map(turn => offset(center, bearing + turn, radius))
}

export function parseRoute(data) {
  const route = data?.routes?.[0]
  if (data?.code !== 'Ok' || !route) throw Error('步行路线服务没有返回结果')
  return {
    snaps: data.waypoints.map(w => w.distance),
    stops: data.waypoints.map(w => w.location),
    legs: route.legs.map(leg => {
      const path = []
      const steps = []
      let along = 0
      for (const step of leg.steps) {
        const line = step.geometry.coordinates
        steps.push({at: along, type: step.maneuver.type, modifier: step.maneuver.modifier || '', name: step.name || ''})
        for (const p of line) {
          const last = path.at(-1)
          if (last && last[0] === p[0] && last[1] === p[1]) continue
          if (last) along += meters(last, p)
          path.push(p)
        }
      }
      return {path, steps, meters: along, seconds: leg.duration}
    })
  }
}

// 返回 null 表示不适合步行测试；数值越小越合适。
export function loopScore(plan) {
  const total = plan.legs.reduce((sum, leg) => sum + leg.meters, 0)
  const snaps = plan.snaps.slice(1, -1)
  if (snaps.some(d => d > 70) || plan.legs.some(leg => leg.meters < 80 || leg.path.length < 2)) return null
  if (total < 350 || total > 1600) return null
  return Math.abs(total - 750) + snaps.reduce((sum, d) => sum + d, 0)
}

export async function fetchRoute(points) {
  const response = await fetch(SERVICE + points.map(p => p.map(v => v.toFixed(6)).join(',')).join(';')
    + '?overview=false&steps=true&geometries=geojson', {signal: AbortSignal.timeout(12000)})
  if (!response.ok) throw Error('步行路线服务暂时不可用')
  return parseRoute(await response.json())
}

export async function planLoop(origin, {bearing = 0, request = fetchRoute, pause = 1100} = {}) {
  let best = null
  let failure = null
  const tries = [[0, 95], [120, 95], [240, 95], [60, 130], [180, 130], [300, 65]]
  for (const [i, [turn, radius]] of tries.entries()) {
    // 公共服务要求每秒不超过一次请求
    if (i) await new Promise(resolve => setTimeout(resolve, pause))
    try {
      const plan = await request([origin, ...loopStops(origin, bearing + turn, radius), origin])
      const score = loopScore(plan)
      if (score !== null && (!best || score < best.score)) best = {score, plan}
      if (best?.score < 400) break
    } catch (error) {
      if (failure) break
      failure = error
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

const TURNS = {
  left: ['↰', '左转'], right: ['↱', '右转'], 'slight left': ['↖', '靠左走'], 'slight right': ['↗', '靠右走'],
  'sharp left': ['↰', '向左急转'], 'sharp right': ['↱', '向右急转'], uturn: ['↶', '掉头']
}

export function guide(leg, along) {
  for (const step of leg.steps) {
    if (step.at <= along + 4 || step.type === 'depart') continue
    if (step.type === 'arrive') break
    const turn = TURNS[step.modifier]
    if (turn) return {arrow: turn[0], text: turn[1] + (step.name ? '进入' + step.name : ''), meters: step.at - along}
  }
  return {arrow: '↑', text: '到达本站', meters: Math.max(0, leg.meters - along)}
}
