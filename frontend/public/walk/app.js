import {guide, locate, meters, planLoop, pointAt, toBaidu, walkThrough} from './route.js'

const $ = id => document.getElementById(id)
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c])
const fmt = m => m >= 1000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m) + ' 米'
const STOP_SECONDS = 60, ARRIVE = 30, LEAVE = 45, STALE = 30000, WEAK = 60
const DEMO = [123.4430, 41.8135] // 模拟模式固定用沈阳惠工街附近，BD-09
const STATE = 'walk-state-v2', RECORDS = 'walk-records-v2'

let phase = 'home', simulated = false, route = null, idx = 0, fix = null, along = 0, joined = false
let started = 0, following = true, bearing = Math.floor(Math.random() * 360), track = []
let watchId = null, wakeLock = null, rerouting = false, lastReroute = 0, simDistance = 0, simWait = 0, busy = 0
let records = read(RECORDS) || []

function read(key) {
  try { return JSON.parse(localStorage.getItem(key)) } catch { return null }
}
function write(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true } catch { return false }
}
function save() {
  if (route && !simulated) write(STATE, {route, idx, track, phase: phase === 'arrived' ? 'moving' : phase})
}

let hintTimer
function hint(text) {
  clearTimeout(hintTimer)
  $('hint').textContent = text
  $('hint').hidden = false
  hintTimer = setTimeout(() => { $('hint').hidden = true }, 3500)
}

// ---------- 百度地图 ----------
let loading
function loadBaidu() {
  if (window.BMap?.Map) return Promise.resolve()
  loading ||= (async () => {
    const ak = window.WALK_BAIDU_AK || (await (await fetch('/driver-map.json')).json()).ak
    if (!ak) throw Error('没有配置百度地图密钥')
    await new Promise((resolve, reject) => {
      const script = document.createElement('script')
      const timer = setTimeout(() => reject(Error('百度地图加载超时，请检查网络')), 15000)
      window.walkBaiduReady = () => { clearTimeout(timer); resolve() }
      script.onerror = () => { clearTimeout(timer); reject(Error('百度地图加载失败，请检查网络')) }
      script.src = 'https://api.map.baidu.com/api?v=3.0&ak=' + encodeURIComponent(ak) + '&callback=walkBaiduReady'
      document.head.append(script)
    })
  })().catch(error => { loading = null; throw error })
  return loading
}
const bp = p => new BMap.Point(p[0], p[1])
const lp = p => [p.lng, p.lat]
function searchWalk(from, to) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('百度步行规划超时，请重试')), 12000)
    const walking = new BMap.WalkingRoute(map, {onSearchComplete: result => {
      clearTimeout(timer)
      const line = walking.getStatus() === 0 && result?.getPlan(0)?.getRoute(0)
      if (!line) return reject(Error('百度没有找到可走的路线，换个位置再试'))
      resolve({
        path: line.getPath().map(lp),
        steps: Array.from({length: line.getNumSteps()}, (_, i) => ({at: lp(line.getStep(i).getPosition()), text: line.getStep(i).getDescription(false)}))
      })
    }})
    walking.search(bp(from), bp(to))
  })
}

let map, opened = false, me, circle, trail, layers = []
function openMap(center) {
  $('view').hidden = false
  opened = true
  if (!map) {
    map = new BMap.Map('map', {enableMapClick: false})
    map.enableScrollWheelZoom()
    map.addEventListener('dragstart', () => { following = false; $('follow').hidden = !['moving', 'arrived'].includes(phase) })
  }
  map.centerAndZoom(bp(center), 18)
}
function closeMap() {
  map?.clearOverlays()
  me = circle = trail = null
  layers = []; opened = false
}
function badge(html, size, position, zIndex) {
  const label = new BMap.Label(html, {position: bp(position), offset: new BMap.Size(-size / 2, -size / 2)})
  label.setStyle({border: '0', padding: '0', background: 'transparent'})
  map.addOverlay(label)
  label.setZIndex(zIndex)
  return label
}
function drawRoute() {
  if (!opened || !route) return
  layers.forEach(o => map.removeOverlay(o))
  layers = []
  const last = route.legs.length - 1
  const order = route.legs.map((_, i) => i).sort((a, b) => (a === idx) - (b === idx))
  for (const i of order) {
    const line = new BMap.Polyline(route.legs[i].path.map(bp), {
      strokeColor: i < idx ? '#98a6b5' : i === idx ? '#146cff' : '#7fb0ef', strokeWeight: i === idx ? 8 : 5, strokeOpacity: .9
    })
    map.addOverlay(line); layers.push(line)
  }
  const pin = (text, cls, at, z) => layers.push(badge(`<div class="pin ${cls}">${text}</div>`, 30, at, z))
  route.stops.forEach((s, i) => {
    const now = i === idx && phase !== 'ready'
    pin(i < idx ? '✓' : i === last ? '回' : i + 1, i < idx ? 'done' : now ? 'now' : '', s.at, now ? 500 : 300)
  })
  records.filter(r => r.kind === 'extra' && r.routeId === route.id).forEach(r => pin('P', 'extra', [r.longitude, r.latitude], 400))
}
function drawMe() {
  if (!opened || !fix) return
  const p = bp(fix.at)
  if (!me) {
    circle = new BMap.Circle(p, fix.accuracy, {strokeColor: '#1266f5', strokeWeight: 1, strokeOpacity: .5, fillColor: '#1266f5', fillOpacity: .08})
    trail = new BMap.Polyline([], {strokeColor: '#7a4be0', strokeWeight: 3, strokeOpacity: .65})
    map.addOverlay(circle); map.addOverlay(trail)
    me = badge('<div class="me"></div>', 22, fix.at, 900)
  }
  me.setPosition(p)
  circle.setCenter(p); circle.setRadius(fix.accuracy)
  trail.setPath(track.map(bp))
  if (following && ['moving', 'arrived'].includes(phase)) {
    if (map.getZoom() < 18) map.centerAndZoom(p, 18)
    else map.panTo(p, {noAnimation: true})
  }
}
function overview() {
  if (!route || !opened) return
  map.setViewport(route.legs.flatMap(l => l.path.map(bp)), {margins: [45, 38, 50, 38], enableAnimation: false})
}

// ---------- 定位 ----------
function geoError(error) {
  if (!window.isSecureContext) return '当前地址不是 HTTPS，手机浏览器不允许定位'
  if (error?.code === 1) return '定位被拒绝。请到 设置 → 隐私与安全性 → 定位服务 → Safari 网站，选“使用期间”并打开“精确位置”，再刷新本页'
  if (error?.code === 3) return '定位超时。请走到窗边或室外再试'
  return '暂时拿不到定位，请检查手机定位服务'
}
const toFix = ({coords: c, timestamp}) => ({at: toBaidu([c.longitude, c.latitude]), gps: [c.longitude, c.latitude], accuracy: c.accuracy, time: Math.min(timestamp, Date.now())})
const options = {enableHighAccuracy: true, timeout: 15000, maximumAge: 0}
function currentPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(Error('这个浏览器不支持定位'))
    navigator.geolocation.getCurrentPosition(p => resolve(toFix(p)), e => reject(Error(geoError(e))), options)
  })
}
function startWatch() {
  stopWatch()
  if (simulated) return
  watchId = navigator.geolocation.watchPosition(p => onFix(toFix(p)), e => { if (e.code === 1) hint(geoError(e)) }, options)
}
function stopWatch() {
  if (watchId !== null) navigator.geolocation.clearWatch(watchId)
  watchId = null
}
async function keepAwake() {
  try { wakeLock = await navigator.wakeLock?.request('screen') } catch { wakeLock = null }
}
function onFix(next) {
  if (fix && next.time < fix.time) return
  fix = next
  const usable = next.accuracy <= WEAK
  if (usable && ['moving', 'arrived'].includes(phase)) {
    if (!track.length || meters(track.at(-1), next.at) > 4) track.push(next.at)
    const distance = meters(next.at, route.stops[idx].at)
    if (phase === 'moving' && distance <= ARRIVE) return arrive()
    if (phase === 'arrived' && distance > LEAVE) {
      phase = 'moving'; started = 0
      hint('已离开本站，停靠计时取消')
      render()
    }
    const place = locate(route.legs[idx].path, next.at, along)
    along = place.along
    if (place.off < 25) joined = true
    if (place.off > 50 && joined && phase === 'moving') reroute()
  }
  updateLive()
  drawMe()
}
async function reroute() {
  if (rerouting || simulated || Date.now() - lastReroute < 20000) return
  rerouting = true; lastReroute = Date.now()
  const target = idx, current = route
  try {
    const plan = await walkThrough([fix.at, route.stops[idx].at], searchWalk)
    if (route !== current || idx !== target || phase !== 'moving') return
    route.legs[idx] = plan.legs[0]
    along = 0; joined = false
    drawRoute(); save(); hint('已偏离路线，本段重新规划')
  } catch { hint('已偏离路线，重新规划失败，请看地图走向目标点') } finally { rerouting = false }
}

// ---------- 作业流程 ----------
function arrive() {
  phase = 'arrived'; started = Date.now()
  render(); drawMe()
}
function finishStop(kind) {
  if (phase !== 'arrived') return
  if (Date.now() - fix.time > STALE) return hint('定位已过期，等新位置后再确认')
  addRecord(kind, route.stops[idx].name)
  started = 0; idx++; along = 0; joined = false; simDistance = 0; simWait = 0
  if (idx === route.stops.length) {
    phase = 'done'
    stopWatch(); wakeLock?.release?.(); wakeLock = null
    render(); overview()
  } else {
    phase = 'moving'
    render()
    hint(kind === 'auto' ? '停满 1 分钟，已自动记录' : '已确认停靠，去下一站')
  }
  save()
}
function addRecord(kind, name) {
  records.unshift({
    kind, name, routeId: route.id, simulated, time: new Date().toISOString(),
    coord: 'bd09ll', gps: fix.gps || null, longitude: +fix.at[0].toFixed(6), latitude: +fix.at[1].toFixed(6), accuracy: Math.round(fix.accuracy),
    toStop: kind === 'extra' ? null : Math.round(meters(fix.at, route.stops[idx].at))
  })
  if (!write(RECORDS, records)) hint('手机存储不可用，刷新后记录会丢失')
}
function begin() {
  phase = 'moving'; following = true; along = 0; joined = false; simDistance = 0
  track = []
  startWatch(); keepAwake(); render(); drawMe(); save()
}
function reset() {
  busy++
  stopWatch(); wakeLock?.release?.(); wakeLock = null
  localStorage.removeItem(STATE)
  phase = 'home'; route = null; idx = 0; fix = null; track = []; started = 0; simulated = false
  closeMap()
  render()
}
async function generate(useSimulation) {
  const run = ++busy
  simulated = useSimulation
  phase = 'planning'
  render(simulated ? '正在找附近的步行路线…' : '正在获取手机位置…')
  try {
    if (simulated) fix = {at: DEMO, accuracy: 5, time: Date.now()}
    else if (!fix || fix.accuracy > WEAK || Date.now() - fix.time > STALE) fix = await currentPosition()
    if (run !== busy) return
    if (fix.accuracy > 200) throw Error(`定位精度只有 ±${Math.round(fix.accuracy)} 米。请打开“精确位置”，或走到室外再试`)
    render('正在加载百度地图…')
    await loadBaidu()
    if (run !== busy) return
    openMap(fix.at); drawMe()
    render('正在找附近的步行路线，大约几秒…')
    const plan = await planLoop(fix.at, {bearing, search: searchWalk})
    if (run !== busy) return
    setRoute(plan)
  } catch (error) {
    if (run !== busy) return
    phase = 'home'
    render('', error.message)
  }
}
function setRoute(plan) {
  const names = ['一号测试点', '二号测试点', '三号测试点', '回到起点']
  route = {id: Date.now().toString(36), legs: plan.legs, stops: plan.stops.slice(1).map((at, i) => ({name: names[i], at}))}
  idx = 0; phase = 'ready'; track = []
  render(); overview(); save()
}

// ---------- 界面 ----------
function render(message = '', error = '') {
  const running = phase === 'moving' || phase === 'arrived'
  $('guide').hidden = $('fix').hidden = $('report').hidden = !running
  $('follow').hidden = !running || following
  $('confirm').hidden = phase !== 'arrived'
  $('view').hidden = !opened
  drawRoute()
  const panel = $('panel')
  if (phase === 'planning') panel.innerHTML = `<h2>${esc(message)}</h2><p>请保持页面打开。</p><button class="secondary" id="cancel">取消</button>`
  if (phase === 'home') {
    const old = read(STATE)
    panel.innerHTML = `<h1>收运导航 · 步行测试</h1>
      <p>以你现在的位置为起点，在附近找 3 个能走到的测试点，绕一圈回来，约 10～15 分钟。</p>
      ${error ? `<p style="color:#a34410"><b>${esc(error)}</b></p>` : ''}
      <button class="primary" id="locate">用手机定位生成路线</button>
      ${old?.route && ['moving', 'ready'].includes(old.phase) ? '<button class="secondary" id="resume" style="margin-top:10px">继续上次的路线</button>' : ''}
      <button class="secondary" id="sim" style="margin-top:10px">不出门，先看模拟</button>
      <p style="margin-bottom:0">点上面的按钮后，你的坐标会发给百度地图，用来查步行路线和加载底图。停靠和上报记录只存在这台手机里。</p>`
  }
  if (phase === 'ready') {
    const total = route.legs.reduce((s, l) => s + l.meters, 0)
    panel.innerHTML = `<h2>附近测试路线${simulated ? ' · 模拟' : ''}</h2>
      <p>全程 <b>${fmt(total)}</b>，步行约 <b>${Math.ceil(total / 72)}</b> 分钟，另加每站停靠最多 1 分钟。</p>
      ${stopList()}
      <p>路线来自地图数据，小区门禁、施工可能没标出来。走不通就换一条，过马路请看路。</p>
      <button class="primary" id="go">开始导航</button>
      <div class="row" style="margin-top:10px"><button class="secondary" id="another">换一条</button><button class="secondary" id="quit">返回</button></div>`
  }
  if (running) {
    const stop = route.stops[idx]
    panel.innerHTML = `<div class="row"><span class="num now">${idx + 1}</span><div class="grow"><small>${phase === 'arrived' ? '已到达' : '前往'} · ${idx + 1}/${route.stops.length}${simulated ? ' · 模拟' : ''}</small><h2>${esc(stop.name)}</h2></div><h2 id="distance"></h2></div>
      <p>${phase === 'arrived' ? '停满 1 分钟自动确认，也可以直接点圆环。' : '走到 30 米内自动开始停靠计时。请保持屏幕亮着。'}</p>
      <div class="row"><button class="secondary" id="list">点位和记录</button><button class="secondary" id="all">看全程</button><button class="secondary" id="quit">结束</button></div>`
  }
  if (phase === 'done') {
    const walked = track.slice(1).reduce((s, p, i) => s + meters(track[i], p), 0)
    panel.innerHTML = `<h2>✓ 全部点位已完成</h2><p>定位轨迹约 <b>${fmt(walked)}</b>（紫色细线），可以和蓝灰色的规划路线对比，看定位偏了多少。</p>
      <button class="primary" id="list">查看停靠记录</button><button class="secondary" id="quit" style="margin-top:10px">重新开始</button>`
  }
  bind({
    locate: () => generate(false), sim: () => generate(true), cancel: reset, resume, go: begin,
    another: () => { bearing += 47; generate(simulated) },
    list: showList, all: () => { following = false; $('follow').hidden = false; overview() },
    quit: () => {
      if (!running) return reset()
      popup('结束这次测试？', '<p>进度会清空，已保存的停靠和上报记录会保留。</p><button class="primary" id="sure">结束</button>', {sure: () => { $('modal').close(); reset() }})
    }
  })
  if (running) updateLive()
  if (opened) map.checkResize()
}
function bind(actions) {
  for (const [id, action] of Object.entries(actions)) if ($(id)) $(id).onclick = action
}
function stopList() {
  return route.stops.map((s, i) => `<div class="stop"><span class="num ${i < idx ? 'done' : i === idx && phase !== 'ready' ? 'now' : ''}">${i < idx ? '✓' : i + 1}</span><div class="grow">${esc(s.name)}</div><small>${i < idx ? '已完成' : fmt(route.legs[i].meters)}</small></div>`).join('')
}
function updateLive() {
  if (!['moving', 'arrived'].includes(phase)) return
  const age = fix ? Date.now() - fix.time : Infinity
  const bad = age > STALE || fix.accuracy > WEAK
  $('fix').className = bad ? 'bad' : ''
  $('fix').textContent = !fix ? '定位中…' : `${simulated ? '模拟定位' : '手机定位'} · ±${Math.round(fix.accuracy)} 米 · ${Math.max(0, Math.round(age / 1000))} 秒前${bad ? ' · 信号弱，暂停判定' : ''}`
  if (!fix) return
  const direct = meters(fix.at, route.stops[idx].at)
  $('distance').textContent = fmt(direct)
  if (phase === 'arrived') {
    $('arrow').textContent = '✓'; $('turn').textContent = '已到达，请停靠'; $('sub').textContent = route.stops[idx].name
    return
  }
  const place = locate(route.legs[idx].path, fix.at, along)
  if (place.off > 50) {
    $('arrow').textContent = '⌖'; $('turn').textContent = '先走到蓝色路线上'; $('sub').textContent = `离路线约 ${fmt(place.off)}，目标直线 ${fmt(direct)}`
    return
  }
  const next = guide(route.legs[idx], place.along)
  $('arrow').textContent = next.arrow
  $('turn').textContent = `${fmt(next.meters)}后${next.text}`
  $('sub').textContent = `${route.stops[idx].name} · 沿路还有 ${fmt(Math.max(0, route.legs[idx].meters - place.along))}`
}
function popup(title, html, actions = {}) {
  $('modal').innerHTML = `<div class="row"><h2 class="grow">${esc(title)}</h2><button id="close" aria-label="关闭">✕</button></div>${html}`
  bind({close: () => $('modal').close(), ...actions})
  if (!$('modal').open) $('modal').showModal()
}
function showList() {
  const kinds = {auto: '自动确认', manual: '手动确认', extra: '上报停车点'}
  const rows = records.filter(r => r.routeId === route.id)
  popup('点位和记录', `${stopList()}<p><b>停靠与上报记录</b></p>
    ${rows.map(r => `<div class="stop"><div class="grow">${esc(r.name)}<br><small>${kinds[r.kind]} · ${new Date(r.time).toLocaleTimeString('zh-CN')} · 精度 ±${r.accuracy} 米${r.toStop === null ? '' : ` · 离点位 ${r.toStop} 米`}</small></div></div>`).join('') || '<p>还没有记录。</p>'}
    <button class="secondary" id="copy" style="margin-top:12px">复制测试数据（含坐标）</button>`, {
    copy: async () => {
      try {
        await navigator.clipboard.writeText(JSON.stringify({coord: 'bd09ll', route, track, records: rows}))
        $('copy').textContent = '已复制，可以粘贴发出'
      } catch { $('copy').textContent = '复制失败，请允许剪贴板权限' }
    }
  })
}
$('report').onclick = () => {
  if (!fix || Date.now() - fix.time > STALE || fix.accuracy > WEAK) return hint('定位信号弱，等位置更新后再上报')
  popup('上报停车点', `<p>位置 ${fix.at[1].toFixed(6)}，${fix.at[0].toFixed(6)}，精度 ±${Math.round(fix.accuracy)} 米。只存在这台手机里，不影响当前站点。</p>
    <input id="note" maxlength="50" placeholder="名称或备注（选填）"><button class="primary" id="submit">保存停车点</button>`, {
    submit: () => {
      addRecord('extra', $('note').value.trim() || '新增停车点')
      $('modal').close(); drawRoute(); hint('停车点已保存')
    }
  })
}
$('confirm').onclick = () => finishStop('manual')
$('follow').onclick = () => { following = true; $('follow').hidden = true; drawMe() }

async function resume() {
  const old = read(STATE)
  const run = ++busy
  simulated = false; phase = 'planning'
  render('正在获取手机位置…')
  try {
    const now = await currentPosition()
    await loadBaidu()
    if (run !== busy) return
    fix = now; route = old.route; idx = old.idx; track = old.track || []; phase = old.phase
    along = 0; joined = false; following = true
    openMap(fix.at)
    if (phase === 'moving') { startWatch(); keepAwake() }
    render(); drawMe()
    if (phase === 'ready') overview()
  } catch (error) {
    if (run !== busy) return
    phase = 'home'; render('', error.message)
  }
}

setInterval(() => {
  if (!['moving', 'arrived'].includes(phase)) return
  if (simulated) simulate()
  if (phase === 'arrived' && started) {
    if (Date.now() - fix.time > STALE) started = Date.now() // 定位中断时重新计时
    const seconds = (Date.now() - started) / 1000 * (simulated ? 10 : 1)
    $('confirm').style.setProperty('--angle', Math.min(360, seconds / STOP_SECONDS * 360) + 'deg')
    $('remain').textContent = Math.ceil(Math.max(0, STOP_SECONDS - seconds)) + ' 秒'
    if (seconds >= STOP_SECONDS) finishStop('auto')
  }
  updateLive()
}, 250)

function simulate() {
  if (phase === 'arrived') { fix.time = Date.now(); return }
  const leg = route.legs[idx]
  simDistance = Math.min(leg.meters, simDistance + 1.3 * 10 * .25)
  onFix({at: pointAt(leg.path, simDistance), accuracy: 5, time: Date.now()})
}

// 站着不动时 iOS 可能不再推送位置，主动补一次。
setInterval(() => {
  if (simulated || !['moving', 'arrived'].includes(phase) || document.hidden) return
  if (!fix || Date.now() - fix.time > 8000) navigator.geolocation.getCurrentPosition(p => onFix(toFix(p)), () => {}, options)
}, 6000)

document.addEventListener('visibilitychange', () => {
  if (!['moving', 'arrived'].includes(phase)) return
  if (document.hidden) { started = 0; return }
  if (phase === 'arrived') started = Date.now() // 切到后台的时间不算停靠
  startWatch(); keepAwake()
})

render()
