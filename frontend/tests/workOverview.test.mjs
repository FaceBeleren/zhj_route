import test from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {createServer} from 'vite'
import {createSSRApp} from 'vue'
import {renderToString} from 'vue/server-renderer'
import {futureDraft,settings,optimizeFuture} from '../src/workFuture.js'
import {defaults} from '../src/workRouteDraft.js'
import {shiftDate} from '../src/workSchedule.js'
import {routeGraph,overview,overviewLegs,movedStops,shortFrequency} from '../src/workOverview.js'

// 奇数日收 x 时走 a-x-c-b，其余日期走 a-b-c。
function sample(){
 const days=Array.from({length:30},(_,i)=>({day:shiftDate('2026-11-01',i)}))
 const row=(key,type,i,extra)=>({key,name:key,longitude:118+i/100,latitude:36,type,minutes:1,volume:100,counts:{},active:30,rules:{},
  schedule:{mode:'interval',period:1,count:1,anchor:'2026-12-01'},...extra})
 const rows=[row('base','base',0),row('dump','disposal',1),row('a','collect',2,{rules:{tripMode:'fixed',trip:1,order:'first'}}),
  row('b','collect',3),row('c','collect',4),row('x','collect',5,{active:15,schedule:{mode:'interval',period:2,count:1,anchor:'2026-12-01'}}),
  row('few','collect',6,{active:1,schedule:null}),row('never','collect',7,{active:0,schedule:null}),
  row('what','unknown',8,{schedule:null}),row('later','collect',9,{schedule:{mode:'interval',period:90,count:1,anchor:'2026-11-20'}}),
  row('lost','collect',10,{longitude:null,latitude:null})]
 const visits=days.flatMap(({day},i)=>(i%2?['a','b','c']:['a','x','c','b']).map((key,k)=>({
  type:'collect',key,trip:1,day,start:Date.parse(day)+k*60000,rank:k+1,size:i%2?3:4,tripKnown:true})))
 const stop=(eventId,location,day,state)=>({eventId,location,day,state,longitude:118,latitude:36.1})
 const work={params:{carCodes:['car'],endDate:days.at(-1).day},days:[...days,{day:'2026-12-01',status:'已排除'}],
  records:[stop('1','U1','2026-11-01','none'),stop('2','U1','2026-11-02','none'),stop('3','U2','2026-11-02','pending'),
   stop('4','U3','2026-11-02','skip'),stop('5','U4','2026-12-01','none')]}
 const stats={visits,rows},matrix={}
 for(const p of rows){matrix[p.key]={};for(const q of rows)matrix[p.key][q.key]={meters:1000,seconds:30}}
 for(const [p,q] of ['ab','bc','ax','xc','cb'])matrix[p][q]={meters:10,seconds:10}
 const draft=futureDraft(work,stats,{...defaults(work,stats),...settings})
 return {work,stats,draft,plan:optimizeFuture(draft,matrix)}
}
test('调序只标真正移动的位置，两点对调时都标出',()=>{
 assert.deepEqual(movedStops(['a','b','c','d'],['a','c','d','b']),[{id:'b',a:2,b:4}])
 assert.deepEqual(movedStops(['a','b','c','d'],['a','d','c','b']).map(x=>x.id),['b','d'])
 assert.deepEqual(movedStops(['a','b'],['a','b']),[])
 assert.deepEqual(movedStops([],[]),[])
 assert.equal(shortFrequency({mode:'weekly',weekdays:[0,4,1],count:1}),'周一、四、日')
 assert.equal(shortFrequency({mode:'interval',period:2,count:2,anchor:'2026-12-01'}),'每2天×2')
})
test('总览区分 A、B 两种走法，天数与里程来自逐日排程',()=>{
 const {work,stats,draft,plan}=sample(),before=JSON.stringify(draft)
 const data=overview(work,stats,draft,plan)
 assert.equal(JSON.stringify(draft),before)
 assert.deepEqual(data.variants.map(v=>[v.key,v.days,v.minTrips,v.maxTrips]),[['A',15,1,1],['B',15,1,1]])
 const total=data.variants.reduce((n,v)=>n+v.mean*v.days,0)
 assert.ok(Math.abs(total-plan.optimized.distance)<1e-6)
 assert.deepEqual(data.moved.map(m=>m.id).sort(),['b#1','c#1'])
 assert.deepEqual(data.inserted.map(s=>[s.key,s.label,s.executed]),[['x','每2天',15]])
 assert.equal(data.crossing.length,0)
})
test('未纳入的位置全部列出原因，无执行日的不再静默丢失，缺坐标不冒充可上图',()=>{
 const {work,stats,draft,plan}=sample()
 const {missing,loose}=overview(work,stats,draft,plan)
 assert.deepEqual(Object.fromEntries(missing.map(m=>[m.name,m.reason])),
  {few:'到访天数不足',never:'统计期未到访',what:'用途待确认',later:'30 天内无执行日',lost:'缺少坐标'})
 assert.deepEqual(missing.filter(m=>!m.located).map(m=>m.name),['lost'])
 assert.deepEqual(loose.map(m=>[m.id,m.active,m.reason]),[['stop:U1',2,'未归属'],['stop:U2',1,'归属待确认']])
})
test('骨架首趟从车队出发、末趟回场，空趟不连线',()=>{
 const p=key=>({key}),draft={base:p('base'),dump:p('dump')}
 const v={trips:[{trip:1,stops:[p('a')]},{trip:2,stops:[]},{trip:3,stops:[p('b')]}]}
 const text=legs=>legs.map(l=>l.from.key+'>'+l.to.key+':'+l.trip)
 assert.deepEqual(text(overviewLegs(v,draft)),['base>a:1','a>dump:1','dump>b:3','b>dump:3','dump>base:3'])
 assert.deepEqual(text(overviewLegs(v,draft,3)),['dump>b:3','b>dump:3'])
 assert.deepEqual(overviewLegs({trips:[{trip:1,stops:[]}]},draft),[])
})
test('总览组件可渲染两种走法、调序和未纳入清单',async()=>{
 const server=await createServer({root:fileURLToPath(new URL('../',import.meta.url)),server:{middlewareMode:true},appType:'custom'})
 try{
  const {default:Component}=await server.ssrLoadModule('/src/components/WorkOverview.vue')
  const html=await renderToString(createSSRApp(Component,{...sample(),api:async()=>[]}))
  for(const text of ['A 走法','B 走法','A / B 对比','收「x」的日期','未纳入位置 · 5 个','30 天内无执行日','无坐标，无法上图'])assert.ok(html.includes(text),text)
 }finally{await server.close()}
})

test('总览只连接同日相邻站，互斥支线保留日期和直通走法',()=>{
 const slots=['a','b','x','y'].map((id,i)=>({id,key:id,main:i<2}))
 const draft={slots,base:{key:'base'},dump:{key:'dump'}}
 const days=[[0,2,1],[0,3,1],[0,1],[1,0]].map((seq,i)=>({variant:i===3?2:1,day:String(i),
  stops:[...seq,5,4].map(index=>({index,trip:1}))}))
 const plan={optimized:{days}}
 const g=routeGraph(plan,draft,1)
 assert.equal(g.groups.length,1)
 assert.deepEqual(g.groups[0].paths.map(p=>[p.points.map(x=>x.id),p.dates]),[[['x'],['0']],[['y'],['1']],[[],['2']]])
 assert.equal(g.legs.find(l=>l.from.key==='a'&&l.to.key==='b').kind,'skip')
 assert.ok(!g.legs.some(l=>l.from.key==='x'&&l.to.key==='y'))
 assert.deepEqual(routeGraph(plan,draft,2).legs.map(l=>l.to.key),['b','a','dump','base'])
})

test('规划每日点进入实线，历史高频改隔日显示周期，不改变原排程',()=>{
 const {work,stats,draft,plan}=sample()
 // 模拟优化器仍以历史高频点 x 作锚点，低频 b 每日插入。
 Object.assign(draft.slots.find(s=>s.key==='b'),{main:false,kind:'周期'})
 Object.assign(draft.slots.find(s=>s.key==='x'),{main:true,kind:'主线'})
 const before=JSON.stringify({draft,plan})
 const data=overview(work,stats,draft,plan)
 for(const v of data.variants){
  assert.deepEqual(v.trips[0].stops.map(s=>s.key).sort(),['a','b','c'])
 }
 assert.deepEqual(data.inserted.map(s=>[s.key,s.kind]),[['x','周期']])
 const legs=[1,2].flatMap(v=>routeGraph(plan,draft,v).legs)
 assert.ok(legs.some(l=>l.to.key==='x'&&l.kind==='periodic'))
 assert.ok(legs.some(l=>l.to.key==='b'&&l.kind==='main'))
 assert.equal(JSON.stringify({draft,plan}),before)
})
