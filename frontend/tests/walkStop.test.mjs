import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import * as routes from '../public/walk/route.js'
import * as stops from '../public/walk/stop.js'

const origin = [123.443,41.8135]
const check = (prev, time, fields = {}, now = time) => stops.assessStop(prev,
  {at:origin, time, accuracy:5, ...fields}, origin, stops.defaults, now)

test('弱定位、过期和快速路过不触发停靠', () => {
  assert.equal(check(null,0,{accuracy:90,at:routes.offset(origin,0,105)}).arrived,false)
  assert.equal(check(null,0,{accuracy:90}).arrived,false)
  assert.equal(check(null,0,{},31000).arrived,false)
  assert.equal(check(null,0,{speed:2}).arrived,false)
  assert.equal(check(null,0,{speed:1}).started,null)
})

test('自动停靠需要定位覆盖完整的一分钟', () => {
  let state = check(null,0)
  for (let time=10000; time<60000; time+=10000) state=check(state,time)
  assert.equal(check(state,50000,{},60000).complete,false)
  assert.equal(check(state,60000).complete,true)
  assert.equal(check(state,85000).elapsed,0)
  assert.equal(check(state,60000,{at:routes.offset(origin,0,12)}).elapsed,0)
  assert.equal(check(state,60000,{at:routes.offset(origin,0,35)}).blocked,true)
})

function page() {
  const els = {}
  let requests = 0
  const ctx = vm.createContext({...routes,...stops,console,
    document:{getElementById:id=>els[id]??={style:{setProperty(){}},showModal(){},close(){}},addEventListener(){}},
    window:{isSecureContext:true},navigator:{geolocation:{getCurrentPosition(ok,err){requests++;err({code:1})}}},
    localStorage:{getItem(){},setItem(){},removeItem(){}},setInterval(){},clearTimeout(){},setTimeout(){}})
  const run = source=>vm.runInContext(source,ctx)
  run(readFileSync(new URL('../public/walk/app.js',import.meta.url),'utf8').replace(/^import .*$/gm,''))
  return {run,requests:()=>requests}
}

test('模拟失败后重新申请手机定位，不沿用模拟坐标', async () => {
  const {run,requests}=page()
  run("loadBaidu=async()=>{throw Error('模拟失败')}")
  await run('generate(true)')
  await run('generate(false)')
  assert.equal(requests(),1)
  assert.equal(run('fix'),null)
})

test('停车点锁定打开上报时的位置，手动确认仅在有效范围内生效', () => {
  const {run}=page()
  run(`stats={samples:0,accuracy:0,reroutes:0,start:Date.now()}
    route={id:'test',stops:[{at:DEMO,name:'stop'}],legs:[{meters:100,path:[offset(DEMO,0,100),DEMO],steps:[]}]}
    phase='moving'
    const sample=at=>onFix({at,time:Date.now(),accuracy:6})
    sample(DEMO)
    $('report').onclick()
    $('note').value='test'
    sample(offset(DEMO,0,80))
    $('submit').onclick()
    $('confirm').onclick()`)
  assert.equal(run('records.length'),1)
  assert.equal(run('records[0].latitude'),origin[1])
  run("sample(DEMO); $('confirm').onclick()")
  assert.equal(run('records[0].kind'),'manual')
  assert.equal(run('phase'),'done')
})

test('指南针处理苹果读数、屏幕转向和绝对角，排除不可靠角度', () => {
  const {run}=page()
  assert.equal(run('readCompass({webkitCompassHeading:0,webkitCompassAccuracy:5},0)'),0)
  assert.equal(run('readCompass({webkitCompassHeading:280},90)'),10)
  assert.equal(run('readCompass({webkitCompassHeading:120,webkitCompassAccuracy:-1},0)'),null)
  assert.equal(run('readCompass({alpha:270,absolute:true},0)'),90)
  assert.equal(run('readCompass({alpha:270,absolute:false},0)'),null)
})

test('拒绝授权仍可导航，指南针过北走短弧，失效后回退到移动方向或蓝点', async () => {
  const {run}=page()
  run(`window.DeviceOrientationEvent={requestPermission:async()=>'denied'}
    window.addEventListener=()=>{}
    $('map').classList={toggle(){}}
    phase='moving'
    fix={accuracy:5,speed:1.2,heading:90,time:Date.now()}`)
  await run("$('compass').onclick()")
  assert.equal(run('rotation'),90)
  assert.equal(run('compassOn'),false)
  run("window.DeviceOrientationEvent.requestPermission=async()=>'granted'")
  await run("$('compass').onclick()")
  run('orientation({webkitCompassHeading:359});orientation({webkitCompassHeading:1})')
  assert.equal(run('rotation'),1)
  run('compassAt-=4000;updateHeading()')
  assert.equal(run('rotation'),90)
  run('fix.speed=0;updateHeading()')
  assert.equal(run('rotation'),null)
  run('stopWatch()')
  assert.equal(run('compassOn'),false)
})
