import {guide, locate, meters, planLoop, pointAt, toBaidu, walkThrough} from './route.js'
import {assessStop, capture, defaults, usable} from './stop.js'

const $ = id => document.getElementById(id)
const esc = s => String(s).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'})[c])
const fmt = m => m >= 1000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m) + ' 米'
let settings = {...defaults}, stop = null, lastSpeech = '', listener = 0, stats = {}
const DEMO = [123.4430, 41.8135] // 模拟模式固定用沈阳惠工街附近，BD-09
const STATE = 'walk-state-v2', RECORDS = 'walk-records-v2'

let phase = 'home', simulated = false, route = null, idx = 0, fix = null, along = 0, joined = false
let following = true, bearing = Math.floor(Math.random() * 360), track = []
let watchId = null, wakeLock = null, rerouting = false, lastReroute = 0, simDistance = 0, busy = 0
let records = read(RECORDS) || []

function read(key) {
  try { return JSON.parse(localStorage.getItem(key)) } catch { return null }
}
function write(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); return true } catch { return false }
}
function save() {
  if (route && !simulated) write(STATE, {route, idx, track, settings, stats, phase: phase === 'arrived' ? 'moving' : phase})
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
    me = badge('<div class="me" style="position:relative"><svg width="44" height="44" viewBox="0 0 44 44"><path fill="#1266f5" stroke="white" stroke-width="3" stroke-linejoin="round" d="M22 3L38 39L22 32L6 39Z"/></svg></div>', 22, fix.at, 900)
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
  if (error?.code === 1) return '定位被拒绝。请在设置 → 隐私与安全性 → 定位服务中找到 Chrome 或 Safari 浏览器网站，允许使用期间定位并开启精确位置，刷新后允许本站定位'
  if (error?.code === 3) return '定位超时。请走到窗边或室外再试'
  return '暂时拿不到定位，请检查手机定位服务'
}
const toFix = ({coords: c, timestamp}) => ({heading:c.heading, at: toBaidu([c.longitude, c.latitude]), gps: [c.longitude, c.latitude], accuracy: c.accuracy, speed: c.speed >= 0 ? c.speed : null, time: Math.min(timestamp, Date.now())})
const options = {enableHighAccuracy: true, timeout: 15000, maximumAge: 0}
function currentPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(Error('这个浏览器不支持定位'))
    navigator.geolocation.getCurrentPosition(p => resolve(toFix(p)), e => reject(Error(geoError(e))), options)
  })
}
// 地图保持北朝上。相对旋转角没有北向基准，不能当作指南针。
let compassOn = false, compassBusy = false, compassAt = 0, compassDeg = null, rotation = null
function readCompass(e, screenAngle) {
  const {webkitCompassHeading:h, webkitCompassAccuracy:a} = e
  if (Number.isFinite(h) && h>=0 && h<=360) {
    if (Number.isFinite(a) && (a<0 || a>45)) return null
    return (h + screenAngle + 360) % 360
  }
  return e.absolute && Number.isFinite(e.alpha) ? (720 - e.alpha + screenAngle) % 360 : null
}
function orientation(e) {
  if (!compassOn || document.hidden) return
  const value = readCompass(e, window.screen?.orientation?.angle ?? window.orientation ?? 0)
  if (value === null) return
  compassAt = Date.now()
  compassDeg = value
  updateHeading()
}
function listenCompass(active) {
  compassDeg = null
  for (const event of ['deviceorientationabsolute','deviceorientation']) {
    if (active && compassOn) window.addEventListener(event,orientation)
    else window.removeEventListener?.(event,orientation)
  }
}
function updateHeading() {
  const button = $('compass'), layer = $('map')
  const running = ['moving','arrived'].includes(phase)
  button.hidden = !running || simulated
  if (!layer.classList) return
  const now = Date.now()
  const compass = compassOn && compassDeg !== null && now-compassAt < 3000
  const course = usable(fix,settings.radius) && now-fix.time < 5000 && fix.speed >= 0.8 &&
    Number.isFinite(fix.heading) && fix.heading >= 0 && fix.heading < 360
  const deg = running && usable(fix,settings.radius) ? (compass ? compassDeg : course ? fix.heading : null) : null
  layer.classList.toggle('directed',deg !== null)
  if (deg === null) rotation = null
  else {
    // 跨过正北时沿最短方向旋转。
    rotation = rotation === null ? deg : rotation + ((deg - rotation % 360 + 540) % 360 - 180)
    layer.style.setProperty('--heading',rotation+'deg')
  }
  const dir = deg === null ? '' : ['北','东北','东','东南','南','西南','西','西北'][Math.round(deg/45)%8]
  const label = compassBusy ? '等待授权…' : compass && dir ? '手机朝'+dir+' · 关闭指南针' :
    (dir ? '行进向'+dir+' · ' : '') + (compassOn ? '指南针无读数 · 关闭' : '开启指南针')
  if (button.textContent !== label) button.textContent = label
}
$('compass').onclick = async () => {
  if (compassBusy) return
  if (compassOn) { compassOn = false; listenCompass(false); updateHeading(); return }
  const sensor = window.DeviceOrientationEvent
  if (!sensor) return hint('当前浏览器不支持指南针，移动时可使用定位方向')
  const run = listener
  compassBusy = true
  updateHeading()
  try {
    const granted = !sensor.requestPermission || await sensor.requestPermission(true) === 'granted'
    if (run !== listener) return
    if (!granted) return hint('未授权指南针，仍可继续导航')
    compassOn = true
    listenCompass(true)
    hint('保持手机平放，箭头指向屏幕上沿的方向')
  } catch { hint('无法启用指南针，仍可继续导航') }
  finally { compassBusy = false; updateHeading() }
}

function startWatch() {
  stopWatch(true)
  if (simulated) return
  listenCompass(true)
  const run = listener
  watchId = navigator.geolocation.watchPosition(p => { if (run === listener) onFix(toFix(p)) }, e => {
    if (run !== listener || (e.code === 3 && usable(fix, settings.radius))) return
    invalidate()
    hint(geoError(e))
  }, options)
}
function stopWatch(keepCompass = false) {
  listener++
  listenCompass(false)
  if (!keepCompass) compassOn = false
  if (watchId !== null) navigator.geolocation.clearWatch(watchId)
  watchId = null
}
async function keepAwake() {
  try { wakeLock = await navigator.wakeLock?.request('screen') } catch { wakeLock = null }
}
function invalidate() {
  fix = null
  stop = null
  if (phase === 'arrived') phase = 'moving'
  if (phase === 'moving') render()
}
function onFix(next) {
  if (!['moving', 'arrived'].includes(phase) || document.hidden || (fix && next.time < fix.time)) return
  fix = next
  if (usable(next, settings.radius)) {
    stats.samples++; stats.accuracy += next.accuracy
    if (!track.length || meters(track.at(-1), next.at) > 4) track.push(next.at)
    const place = locate(route.legs[idx].path, next.at, along)
    along = place.along
    if (place.off < 25) joined = true
    if (place.off > 50 && joined && phase === 'moving') reroute()
  }
  checkStop()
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
    if (plan.rejected || !plan.legs.length || plan.snaps.at(-1) > settings.radius ||
        meters(plan.legs[0].path[0], fix.at) > 30) throw Error('路线与当前位置或本站不连通')
    route.legs[idx] = plan.legs[0]
    along = 0; joined = false
    stats.reroutes++; drawRoute(); save(); hint('已偏离路线，本段重新规划')
  } catch { hint('已偏离路线，重新规划失败，请看地图走向目标点') } finally { rerouting = false }
}

// ---------- 作业流程 ----------
function checkStop() {
  const was = phase
  stop = simulated && simDistance < route.legs[idx].meters
    ? {arrived:false, reason:'模拟步行中'}
    : assessStop(stop, fix, route.stops[idx].at, settings, Date.now(), simulated)
  phase = stop.arrived ? 'arrived' : 'moving'
  if (phase !== was) {
    render()
    if (phase === 'arrived') speak('已到达'+route.stops[idx].name+'，请停靠')
  }
  if (!stop.arrived) return
  const elapsed = stop.elapsed || 0
  $('confirm').disabled = !!stop.blocked
  $('confirm').style.setProperty('--angle', Math.min(360, elapsed / settings.seconds * 360) + 'deg')
  $('remain').textContent = elapsed >= settings.seconds ? '复核中' : Math.ceil(settings.seconds - elapsed) + ' 秒'
  if (stop.complete) finishStop('auto')
}
function finishStop(kind) {
  if (phase !== 'arrived' || document.hidden) return
  const current = assessStop(stop, fix, route.stops[idx].at, settings, Date.now(), simulated)
  if (!current.arrived || current.blocked || (kind === 'auto' && !current.complete)) return hint('请停在点位附近，等待有效定位')
  addRecord(kind, route.stops[idx].name)
  stop = null; idx++; along = 0; joined = false; simDistance = 0
  if (idx === route.stops.length) {
    phase = 'done'; stats.end = Date.now(); speak('全部点位已完成')
    stopWatch(); wakeLock?.release?.(); wakeLock = null
    render(); overview()
  } else {
    phase = 'moving'
    render()
    speak('已确认停靠，前往'+route.stops[idx].name)
    hint(kind === 'auto' ? '已自动记录停靠' : '已确认停靠，去下一站')
  }
  save()
}
function addRecord(kind, name, position = capture(fix)) {
  records.unshift({kind, name, routeId: route.id, simulated, ...position,
    toStop: kind === 'extra' ? null : Math.round(meters(fix.at, route.stops[idx].at))})
  if (!write(RECORDS, records)) hint('手机存储不可用，刷新后记录会丢失')
}
function begin() {
  stats = {start:Date.now(), samples:0, accuracy:0, reroutes:0, planned:route.legs.reduce((s,l)=>s+l.meters,0)}
  stop = null; lastReroute = 0; lastSpeech = ''
  speak('开始步行测试')
  phase = 'moving'; following = true; along = 0; joined = false; simDistance = 0
  track = usable(fix, settings.radius) ? [fix.at] : []
  startWatch(); keepAwake(); render(); drawMe(); save()
}
function reset() {
  busy++
  window.speechSynthesis?.cancel(); lastSpeech = ''
  stopWatch(); wakeLock?.release?.(); wakeLock = null
  localStorage.removeItem(STATE)
  phase = 'home'; route = null; idx = 0; fix = null; track = []; stop = null; simulated = false
  closeMap()
  render()
}
async function generate(useSimulation) {
  const run = ++busy
  simulated = useSimulation
  phase = 'planning'
  render(simulated ? '正在找附近的步行路线…' : '正在获取手机位置…')
  try {
    const next = simulated ? {at: DEMO, accuracy: 5, time: Date.now()} : await currentPosition()
    if (run !== busy) return
    fix = next
    if (!usable(fix, settings.radius)) throw Error(`定位过期或精度不足（±${Math.round(fix.accuracy)} 米），请到室外开启精确位置后重试`)
    render('正在加载百度地图…')
    await loadBaidu()
    if (run !== busy) return
    openMap(fix.at); drawMe()
    render('正在找附近的步行路线，大约几秒…')
    const plan = await planLoop(fix.at, {bearing, search: searchWalk, ...settings, active:()=>run===busy})
    if (run !== busy) return
    setRoute(plan)
  } catch (error) {
    if (run !== busy) return
    closeMap(); fix = null; route = null; phase = 'home'
    render('', error.message)
  }
}
function setRoute(plan) {
  const names = plan.legs.map((_, i) => i === plan.legs.length - 1 ? '回到起点' : '测试点 ' + (i+1))
  route = {id: Date.now().toString(36), legs: plan.legs, stops: plan.stops.slice(1).map((at, i) => ({name: names[i], at}))}
  idx = 0; phase = 'ready'; track = []
  render(); overview(); save()
}

// ---------- 界面 ----------
function speak(text, key = text) {
  if (!settings.voice || !window.speechSynthesis || lastSpeech === key || document.hidden) return
  lastSpeech = key
  const msg = new SpeechSynthesisUtterance(text)
  msg.lang = 'zh-CN'
  speechSynthesis.cancel()
  speechSynthesis.speak(msg)
}

const fields = [
  ['length','目标距离',[500,750,1000],'米'],
  ['count','测试点数',[2,3,5],'个'],
  ['radius','到点半径',[15,20,30],'米'],
  ['seconds','停靠时长',[5,15,30,60],'秒']
]
function controls() {
  return fields.map(([key,title,values,unit]) => `<fieldset><legend>${title}</legend><div class="choices">${values.map(n =>
    `<label><input type="radio" name="${key}" value="${n}" ${settings[key]===n?'checked':''}><span>${n} ${unit}</span></label>`).join('')}</div></fieldset>`).join('')+
    `<label class="voice"><input type="checkbox" id="voice" ${settings.voice?'checked':''} ${window.speechSynthesis?'':'disabled'}>语音提醒 · 转弯与到站</label>`
}
function summary(walked) {
  const rows = records.filter(r=>r.routeId===route.id)
  const count = k=>rows.filter(r=>r.kind===k).length
  const duration = Math.max(0,Math.round((stats.end-stats.start)/1000))
  const measurements = [
    ['原计划',fmt(stats.planned || route.legs.reduce((a,l)=>a+l.meters,0))],
    [simulated?'模拟轨迹':'定位轨迹',fmt(walked)],
    ['总用时',Math.floor(duration/60)+'分'+duration%60+'秒'],
    ['平均定位精度',stats.samples?'±'+Math.round(stats.accuracy/stats.samples)+' 米':'—'],
    ['自动停靠',count('auto')+' 次'],['手动停靠',count('manual')+' 次'],
    ['新增停车点',count('extra')+' 个'],['偏航重算',stats.reroutes+' 次']
  ]
  return `<div class="summary">${measurements.map(([k,v])=>`<div><small>${k}</small><b>${v}</b></div>`).join('')}</div>`
}
function render(message = '', error = '') {
  const running = phase === 'moving' || phase === 'arrived'
  updateHeading()
  $('guide').hidden = $('fix').hidden = $('report').hidden = !running
  $('follow').hidden = !running || following
  $('confirm').hidden = phase !== 'arrived'
  $('view').hidden = !opened
  drawRoute()
  const panel = $('panel')
  if (phase === 'planning') panel.innerHTML = `<h2>${esc(message)}</h2><p>请保持页面打开。</p><button class="secondary" id="cancel">取消</button>`
  if (phase === 'home') {
    const old = read(STATE)
    panel.innerHTML = `<div class="intro"><svg width="46" height="46" viewBox="0 0 48 48" aria-hidden="true"><rect width="48" height="48" rx="15" fill="#08745f"/><path stroke="white" stroke-width="3" fill="none" d="M13 33h16a5 5 0 0 0 0-10H18a5 5 0 0 1 0-10h14"/><circle cx="33" cy="13" r="5" fill="#b9f594"/><circle cx="13" cy="33" r="4" fill="white"/></svg>
      <div><h1>附近步行测试</h1><small>从当前位置出发，逐站停靠再返回</small></div></div>
      ${error ? `<p class="error">${esc(error)}</p>` : ''}
      ${old?.route && ['moving', 'ready'].includes(old.phase) ? '<button class="secondary" id="resume">继续上次的路线</button>' : ''}
      ${controls()}
      <button class="primary" id="locate">用手机定位生成路线</button>
      ${window.location?.hash.length===65 ? '<button class="secondary" id="safariCopy" style="margin-top:10px">复制完整链接到 Safari</button>' : ''}
      <button class="secondary" id="sim" style="margin-top:10px">不出门，先看模拟 · 10 倍速</button>
      <p>手机定位会将坐标发给百度地图查询步行路线。模拟使用固定地点。轨迹和停靠记录只保存在本机。</p>`
    panel.onchange = e => {
      const input = e.target
      if (input.id==='voice') settings.voice=input.checked
      else if (fields.some(([key])=>key===input.name)) settings[input.name]=Number(input.value)
    }
  }
  if (phase === 'ready') {
    const total = route.legs.reduce((s, l) => s + l.meters, 0)
    panel.innerHTML = `<h2>附近测试路线${simulated ? ' · 模拟' : ''}</h2>
      <p>全程 <b>${fmt(total)}</b>，步行约 <b>${Math.ceil(total / 72)}</b> 分钟，每站停靠 ${settings.seconds} 秒，可手动确认。</p>
      ${stopList()}
      <p>路线来自地图数据，小区门禁、施工可能没标出来。走不通就换一条，过马路请看路。</p>
      <button class="primary" id="go">开始导航</button>
      <div class="row" style="margin-top:10px"><button class="secondary" id="another">换一条</button><button class="secondary" id="quit">返回</button></div>`
  }
  if (running) {
    const target = route.stops[idx]
    panel.innerHTML = `<div class="row"><span class="num now">${idx + 1}</span><div class="grow"><small>${phase === 'arrived' ? '已到达' : '前往'} · ${idx + 1}/${route.stops.length}${simulated ? ' · 模拟' : ''}</small><h2>${esc(target.name)}</h2></div><h2 id="distance"></h2></div>
      <div id="speed" role="status"></div>
      <p>${phase === 'arrived' ? '停稳 '+settings.seconds+' 秒自动确认，也可以点圆环。' : '进入 '+settings.radius+' 米范围并停稳开始计时。请保持亮屏。'}</p>
      <div class="row"><button class="secondary" id="list">点位和记录</button><button class="secondary" id="all">看全程</button><button class="secondary" id="quit">结束</button></div>`
  }
  if (phase === 'done') {
    const walked = track.slice(1).reduce((s, p, i) => s + meters(track[i], p), 0)
    panel.innerHTML = `<h2>${simulated?'模拟完成':'步行测试完成'}</h2>${summary(walked)}
      <button class="primary" id="list">查看停靠记录</button><button class="secondary" id="quit" style="margin-top:10px">重新开始</button>`
  }
  bind({
    safariCopy: async () => {
      try { await navigator.clipboard.writeText(location.href); $('safariCopy').textContent = '已复制，粘贴到 Safari 地址栏打开' }
      catch { prompt('请复制完整链接，勿转发',location.href) }
    },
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
  updateHeading()
  if (!['moving', 'arrived'].includes(phase)) return
  const age = fix ? Date.now() - fix.time : Infinity
  const bad = !usable(fix, settings.radius)
  $('fix').className = bad ? 'bad' : ''
  $('fix').textContent = !fix ? '定位中…' : `${simulated ? '模拟定位' : '手机定位'} · ±${Math.round(fix.accuracy)} 米 · ${Math.max(0, Math.round(age / 1000))} 秒前${bad ? ' · 信号弱，暂停判定' : ''}`
  $('speed').textContent = bad ? '等待精确定位' : (fix.speed == null ? '速度未知' : fix.speed.toFixed(1)+' m/s') + ' · ' + (stop?.reason || '定位中')
  if (bad) {
    $('distance').textContent = '—'; $('arrow').textContent = '⌖'
    $('turn').textContent = '等待精确定位'; $('sub').textContent = '定位恢复后重新判定'
    return
  }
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
  if (next.meters <= 35 && next.text !== '到达本站') speak('前方'+next.text, idx+'-'+next.text+'-'+Math.round(next.meters+place.along))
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
        await navigator.clipboard.writeText(JSON.stringify({coord: 'bd09ll', route, track, settings, stats, simulated, records: rows}))
        $('copy').textContent = '已复制，可以粘贴发出'
      } catch { $('copy').textContent = '复制失败，请允许剪贴板权限' }
    }
  })
}
$('report').onclick = () => {
  if (!usable(fix, settings.radius)) return hint('定位信号弱，等位置更新后再上报')
  const position = capture(fix)
  popup('上报停车点', `<p>位置 ${fix.at[1].toFixed(6)}，${fix.at[0].toFixed(6)}，精度 ±${Math.round(fix.accuracy)} 米。只存在这台手机里，不影响当前站点。</p>
    <input id="note" maxlength="50" placeholder="名称或备注（选填）"><button class="primary" id="submit">保存停车点</button>`, {
    submit: () => {
      addRecord('extra', $('note').value.trim() || '新增停车点', position)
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
    settings = {...defaults, ...old.settings}; stats = old.stats || {samples:0,accuracy:0,reroutes:0,start:Date.now()}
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
  if (document.hidden) return
  if (simulated) simulate()
  if (phase === 'arrived') checkStop()
  updateLive()
}, 250)

function simulate() {
  if (phase === 'arrived') { fix.time = Date.now(); return }
  const leg = route.legs[idx]
  simDistance = Math.min(leg.meters, simDistance + 1.3 * 10 * .25)
  const at = pointAt(leg.path,simDistance), next = pointAt(leg.path,simDistance+5)
  const heading = (360 + Math.atan2((next[0]-at[0])*Math.cos(at[1]*Math.PI/180), next[1]-at[1])*180/Math.PI)%360
  onFix({at, heading, accuracy: 5, time: Date.now(), speed: simDistance >= leg.meters ? 0 : 1.3})
}

// 站着不动时 iOS 可能不再推送位置，主动补一次。
setInterval(() => {
  if (simulated || !['moving', 'arrived'].includes(phase) || document.hidden) return
  const run = listener
  if (!fix || Date.now() - fix.time > 8000) navigator.geolocation.getCurrentPosition(p => {
    if (run === listener) onFix(toFix(p))
  }, () => {}, options)
}, 6000)

document.addEventListener('visibilitychange', () => {
  if (!['moving', 'arrived'].includes(phase)) return
  if (document.hidden) {
    stopWatch(true); stop = null
    if (!simulated) invalidate()
    else if (phase === 'arrived') { phase = 'moving'; render() }
    return
  }
  startWatch(); keepAwake()
})

render()
