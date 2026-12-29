import {meters} from './route.js'

export const STALE = 30000
export const defaults = {seconds: 60, radius: 30, count: 3, length: 750, voice: false}

export function usable(fix, radius, now = Date.now()) {
  return !!fix && fix.accuracy <= radius && now - fix.time <= STALE && now >= fix.time
}

// 停靠判定只依赖传入的定位和时间，计时中断后须重新进入内圈。
export function assessStop(previous, fix, target, options, now, accelerated = false) {
  const idle = reason => ({arrived: false, started: null, reason})
  if (!usable(fix, options.radius, now)) return idle('定位弱或过期，等待更新')
  const distance = meters(fix.at, target)
  if (distance > options.radius + (previous?.arrived ? 15 : 0)) return idle('前往本站')
  if (distance > options.radius) return {arrived:true, started:null, reason:'请靠近点位', blocked:true}
  if (fix.speed != null && fix.speed > 1.4) return idle('移动中，请停稳')
  if (fix.speed != null && fix.speed > 0.7) return {arrived:true, started:null, reason:'移动中，自动计时已暂停'}
  const interrupted = !previous?.anchor || fix.time - previous.lastTime > STALE ||
    meters(fix.at, previous.anchor) > Math.min(options.radius / 2, 10)
  const started = interrupted ? now : previous.started
  const firstTime = interrupted ? fix.time : previous.firstTime
  const rate = accelerated ? 10 : 1
  const elapsed = (now - started) * rate / 1000
  // 一次定位不足以证明已停留，等待新样本覆盖整个计时间隔。
  const complete = elapsed >= options.seconds && (fix.time - firstTime) * rate >= options.seconds * 1000
  return {arrived:true, started, anchor:interrupted ? fix.at : previous.anchor, lastTime:fix.time,
    firstTime, elapsed, complete, reason: elapsed >= options.seconds && !complete ? '等待定位复核' : '停靠计时中'}
}

export function capture(fix, time = Date.now()) {
  return {time:new Date(time).toISOString(), fixTime:fix.time, coord:'bd09ll', gps:fix.gps || null,
    longitude:+fix.at[0].toFixed(6), latitude:+fix.at[1].toFixed(6), accuracy:Math.round(fix.accuracy)}
}
