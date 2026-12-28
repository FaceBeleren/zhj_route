<template>
 <section class="library">
  <header>
   <button v-if="initial" @click="back">‹ 返回作业分析</button>
   <h2>作业点位库</h2>
   <span class="stretch"></span>
   <select aria-label="数据库点位库" :disabled="busy" :value="library?.id || ''" @change="open($event.target.value)">
    <option disabled value="">选择已生成的点位库</option>
    <option v-for="l in catalog" :key="l.id" :value="l.id">{{l.name}} · {{String(l.created_at).replace('T',' ').slice(0,19)}}</option>
   </select>
   <button v-if="library" @click="download" :disabled="busy">导出原方案快照</button>
  </header>
  <details :open="!initial&&!library"><summary>从分析记录或 JSON 导入</summary>
  <div class="source">
   <b>分析记录</b>
   <select v-model="version" aria-label="历史作业方案" :disabled="busy">
    <option value="" disabled>选择已保存的作业方案</option>
    <option v-for="m in local" :value="m.id" :key="m.id">{{m.name}} · {{new Date(m.time).toLocaleString()}}</option>
   </select>
   <button class="primary" :disabled="busy||!version||!summary" @click="createLocal">进入或生成作业点位库</button>
   <button :disabled="busy" @click="file.click()">导入作业 JSON 生成</button>
   <input hidden ref="file" type="file" accept=".json,application/json" @change="importFile">
   <small>同一岗位优先打开已有库，保留人工设置。</small>
   <div v-if="summary" class="summary">{{summary}}</div>
  </div>
  </details>
  <p v-if="busy">正在处理…</p>
  <p v-if="error" role="alert">{{error}}</p>
  <p v-else-if="notice" role="status">{{notice}}</p>
  <template v-if="library">
   <header><strong>{{library.name}}</strong><span>{{library.target_name}}</span>
    <span>{{library.cars}}　{{library.date_start}} 至 {{library.date_end}}</span>
    <button v-if="source" :disabled="busy" @click="preview">更新点位库</button>
    <button v-if="source" :disabled="busy" @click="separate">另存为独立库</button>
   </header>
   <section v-if="proposals" class="source">
    <b>新增候选 {{proposals.length}} 个</b> 已有位置及匹配范围内的停车不重复加入，原点属性保留。
    <button :disabled="busy||!adding.length" @click="append">追加选中 {{adding.length}} 个</button>
    <button @click="proposals=null">关闭</button>
    <label v-for="p in proposals" :key="p.i"><input type="checkbox" v-model="adding" :value="p.i">{{p.settings.name}} · {{p.eventIds.length}} 次 · {{p.settings.longitude.toFixed(6)}}, {{p.settings.latitude.toFixed(6)}}</label>
   </section>
   <form class="source" @submit.prevent="applyBatch">
    <b>已选 {{checked.length}} / {{filtered.length}}</b>
    <button type="button" @click="checked=filtered.map(p=>p.id)">全选筛选结果</button>
    <button type="button" @click="checked=filtered.map(p=>p.id).filter(id=>!checked.includes(id))">反选</button>
    <button type="button" @click="checked=[]">清空</button>
    <button type="button" :class="{primary:picking}" @click="picking=!picking">地图多选</button>
    <button type="button" :class="{primary:boxing}" @click="boxing=!boxing">框选</button>
    <button v-if="undoRows.length" type="button" :disabled="busy" @click="commit(undoRows,true)">撤销上次批量修改</button>
    <template v-if="checked.length">
     <button type="button" :disabled="busy" @click="applyBatch('collect')">设为收运点</button>
     <button type="button" :disabled="busy" @click="applyBatch('skip')">设为非收运</button>
     <select v-model="field" aria-label="批量属性"><option value="type">用途</option><option value="capacity">垃圾桶</option><option value="time">准入时间</option><option value="trip">指定趟次</option><option value="schedule">收运频次</option></select>
     <select v-if="field==='type'" v-model="batch.type"><option v-for="(l,k) in labels" :key="k" :value="k">{{l}}</option></select>
     <template v-if="field==='capacity'"><input type="number" min="1" required v-model.number="batch.capacity.liter"> L × <input type="number" min="1" required v-model.number="batch.capacity.count"> 个 / 位置</template>
     <template v-if="field==='time'"><input type="time" v-model="batch.time.allowTimeBegin"> 至 <input type="time" v-model="batch.time.allowTimeEnd"> 留空不限</template>
     <template v-if="field==='trip'"><select v-model="batch.trip.tripMode"><option value="fixed">固定</option><option value="prefer">优先</option><option value="any">不限</option></select><input type="number" min="1" required v-model.number="batch.trip.trip"> 趟</template>
     <template v-if="field==='schedule'">
      <select v-model="batch.schedule.mode"><option value="interval">按间隔</option><option value="weekly">按星期</option></select>
      <template v-if="batch.schedule.mode==='interval'">每 <input type="number" min="1" required v-model.number="batch.schedule.period"> 天，基准 <input type="date" required v-model="batch.schedule.anchor"></template>
      <template v-else><label v-for="n in 7" :key="n"><input type="checkbox" v-model="batch.schedule.weekdays" :value="n%7">{{'一二三四五六日'[n-1]}}</label></template>
      <input type="number" min="1" required v-model.number="batch.schedule.count"> 次
     </template>
     <button class="primary" :disabled="busy">批量应用</button>
    </template>
   </form>
   <main>
    <aside>
     <div class="filters">
      <input type="search" v-model.trim="keyword" placeholder="搜索名称、岗位点或原编号">
      <select v-model="filter" aria-label="用途筛选">
       <option v-for="(text,key) in filters" :value="key" :key="key">{{text}} ({{counts[key]}})</option>
      </select>
     </div>
     <div class="list">
      <div v-for="p in filtered" :key="p.id" class="row">
       <input type="checkbox" v-model="checked" :value="p.id" :aria-label="'选择 '+p.settings.name">
       <button type="button"  :class="{chosen:p.id===selected}" @click="choose(p.id)">
       <span class="code">{{code(p)}}</span>
       <span><b>{{p.settings.name}}</b><small>{{p.parentName}} · {{p.location || '未到访'}} · {{p.eventIds.length}} 条停车</small></span>
       <small>{{labels[p.settings.type]}}</small>
      </button>
      </div>
      <p v-if="!filtered.length">没有匹配的位置</p>
     </div>
    </aside>
    <section class="canvas">
     <ParkingMap :key="library.id" ref="map" :groups="markers" :selected="selected" :radius="draft?.radius||30"
        :editable="!picking&&!boxing" :checked="checked" :boxing="boxing" @box="box" @select="mapPick" @move="move" @clear-selection="choose('')" hint="勾选或框选多个位置，橙色描边表示已勾选"/>
     <small>蓝色为收运点，绿色为辅助作业点，灰色为非收运停靠，红色为待核对记录。坐标为 BD09。</small>
    </section>
    <aside class="settings">
     <form v-if="point && draft" @submit.prevent="save">
      <header><b>{{code(point)}} · 位置设置</b><span class="stretch"/><button type="submit" class="primary" :disabled="busy||!dirty">保存修改</button></header>
      <small>{{point.parentName}} · {{point.location || '未到访'}} · 人工归属 {{point.manualCount}} 条</small>
      <label>位置名称<input required maxlength="150" v-model.trim="draft.name"></label>
      <label>用途<select v-model="draft.type" @change="defaultCapacity"><option v-for="(name,key) in labels" :key="key" :value="key">{{name}}</option></select></label>
      <label>规划经度<input required type="number" min="-180" max="180" step="any" v-model.number="draft.longitude"></label>
      <label>规划纬度<input required type="number" min="-90" max="90" step="any" v-model.number="draft.latitude"></label>
      <small v-if="point.historyLng">历史中心 {{point.historyLng.toFixed(6)}}, {{point.historyLat.toFixed(6)}} <button type="button" @click="move(point.historyLng,point.historyLat)">还原</button></small>
      <label>匹配半径（米）<input required type="number" min="1" step="any" v-model.number="draft.radius"></label>
      <label>服务时长（分）<input required type="number" min="0" step="any" v-model.number="draft.minutes"></label>
      <template v-if="draft.type==='collect'">
       <small v-if="draft.schedule">已确认规划频次　{{scheduleLabel(draft.schedule)}}</small>
       <small>原岗位桶配置　{{point.parentBins?.map(b=>b.liter+'L × '+b.count).join('、') || '未登记'}} · {{draft.capacitySource || point.allocation}}</small>
       <label>本位置容量（L）<input type="number" min="0" step="any" required v-model.number="draft.capacity" @input="delete draft.bins;draft.capacitySource='人工调整'"></label>
      </template>
      <WorkRules :r="draft.rules"/>
      <small>永久 ID　{{point.id}}</small>
     </form>
     <p v-else>从左侧或地图选择一个位置。</p>
    </aside>
   </main>
  </template>
  <p v-else-if="!busy">选择已保存的作业方案，或导入之前导出的岗位作业分析 JSON。</p>
 </section>
</template>
<script setup>
import {changes,fillCapacity,newPositions} from '../workPointBatch.js'
import {scheduleLabel} from '../workSchedule.js'
import {computed,ref,onMounted,nextTick,watch} from 'vue'
import {listWork,readWork,readPlan} from '../parkingLibrary.js'
import {types} from '../workAnalysis.js'
import {rulesFrom} from '../workRules.js'
import WorkRules from './WorkRules.vue'
import ParkingMap from './ParkingMap.vue'
const props=defineProps({api:Function,initial:Object})
const emit=defineEmits(['back'])
const labels={...types,skip:'非收运停靠',pending:'待确认',none:'未归属'}
const filters={all:'全部',collect:'收运点',aux:'辅助作业',skip:'非收运',review:'待核对'}
const category=t=>['skip','collect'].includes(t)?t:['none','pending','unknown'].includes(t)?'review':'aux'
const colors={collect:'#2563eb',aux:'#059669',skip:'#64748b',review:'#dc2626'}
const library=ref(),catalog=ref([]),local=ref([]),version=ref(''),selected=ref(''),draft=ref(),original=ref('')
const file=ref(),map=ref(),busy=ref(false),error=ref(''),notice=ref(''),keyword=ref(''),filter=ref('all')
const summary=ref('')
watch(version,async id=>{
 summary.value=''
 if(!id)return
 try{
  const {work:w}=await readWork(id)
  if(id!==version.value)return
  const manual=w.records.filter(r=>r.state==='manual').length
  const skip=w.records.filter(r=>r.state==='skip').length
  summary.value=[w.params.carCodes.join('、'),w.targetName||'岗位 #'+(w.targetId||w.params.routeId),
    w.params.startDate+' 至 '+w.params.endDate,w.points.length+' 个岗位点',w.records.length+' 条停车',
    '人工归属 '+manual+' 条','非收运 '+skip+' 条'].join(' · ')
 }catch(e){error.value=e.message}
},{flush:'sync'})
const root='/api/work-libraries'
const code=p=>'W'+String(p.seq).padStart(3,'0')
const counts=computed(()=>{
 const result={all:0,collect:0,aux:0,skip:0,review:0}
 for(const p of library.value?.points||[]){result.all++;result[category(p.settings.type)]++}
 return result
})
const filtered=computed(()=>(library.value?.points||[]).filter(p=>(filter.value==='all'||category(p.settings.type)===filter.value) &&
 [p.settings.name,p.parentName,p.location,code(p)].some(v=>v.includes(keyword.value))))
const point=computed(()=>library.value?.points.find(p=>p.id===selected.value))
const dirty=computed(()=>draft.value && JSON.stringify(draft.value)!==original.value)
const leave=()=>!dirty.value||window.confirm('放弃当前点位尚未保存的修改？')
const markers=computed(()=>filtered.value.map(p=>{
 const s=p.id===selected.value?draft.value:p.settings
 return {id:p.id,label:code(p),title:s.name,longitude:s.longitude,latitude:s.latitude,
   dayCount:0,count:p.eventIds.length,color:p.id===selected.value?'#ea580c':colors[category(s.type)]}
}))
watch(filtered,rows=>{
 if(!dirty.value && !rows.some(p=>p.id===selected.value))select(rows[0]?.id||'')
})
function choose(id,zoom=true){
 if(busy.value||!leave())return
 select(id)
 if(id&&zoom)nextTick(()=>map.value?.focusHotspot(id))
}
function select(id){
 selected.value=id
 const s=point.value?.settings
 draft.value=s?JSON.parse(JSON.stringify({...s,rules:s.rules||rulesFrom()})):null
 original.value=JSON.stringify(draft.value)
}
function defaultCapacity(){fillCapacity(point.value,draft.value,library.value.points)}
const checked=ref([]),undoRows=ref([]),picking=ref(false),boxing=ref(false),field=ref('type')
const source=ref(null),proposals=ref(null),adding=ref([])
const batch=ref({type:'collect',capacity:{liter:660,count:6},time:rulesFrom(),trip:{tripMode:'fixed',trip:1},
 schedule:{mode:'interval',period:1,count:1,anchor:'',weekdays:[]}})
watch([keyword,filter],()=>{checked.value=[]})
function mapPick(id){
 if(boxing.value||busy.value)return
 if(!picking.value)return choose(id)
 checked.value=checked.value.includes(id)?checked.value.filter(v=>v!==id):[...checked.value,id]
}
function box(ids){checked.value=[...new Set([...checked.value,...ids])];boxing.value=false}
function applyBatch(quick){
 try{
  const key=typeof quick==='string'?'type':field.value
  const value=typeof quick==='string'?quick:batch.value[key]
  const rows=changes(library.value.points,checked.value,key,value)
  if(!rows.length){notice.value='所选位置无需修改';return}
  const text=key==='type'?labels[value]:({capacity:'桶容量',time:'准入时间',trip:'指定趟次',schedule:'收运频次'})[key]
  if(confirm('将修改 '+rows.length+' 个位置的设置（'+text+'）。'+(value==='skip'?'下次匹配将按非收运处理。':'')+'确认保存？'))commit(rows,false)
 }catch(e){error.value=e.message}
}
function commit(rows,undo){
 if(!leave())return
 run(async()=>{
  const before=new Map(library.value.points.map(p=>[p.id,p.settings]))
  const result=await props.api(root+'/'+library.value.id+'/points',request('PUT',rows))
  undoRows.value=undo?[]:rows.map(r=>({id:r.id,revision:r.revision+1,settings:before.get(r.id)}))
  library.value=result;checked.value=[];select(selected.value)
  notice.value=(undo?'已撤销':'已保存')+' · '+rows.length+' 个位置。下次匹配生效，历史方案不变。'
 })
}
function preview(){
 if(!leave())return
 run(async()=>{
  const candidates=await props.api(root+'/'+library.value.id+'/append',request('POST',{work:source.value.work}))
  proposals.value=newPositions(candidates,library.value.points)
  adding.value=[]
 })
}
function append(){
 if(!leave())return
 run(async()=>{
  const body={work:source.value.work,last:library.value.points.at(-1)?.seq||0,indices:adding.value}
  const data=await props.api(root+'/'+library.value.id+'/append',request('POST',body))
  show(data,source.value)
  notice.value='已追加 '+adding.value.length+' 个位置，原点位不变。'
 })
}
function separate(){
 if(!leave())return
 const name=prompt('输入独立库名称。新库使用本次分析数据，已有库保持不变。')
 if(name?.trim())run(()=>generate({...source.value,separate:true,work:{...source.value.work,name:name.trim()}}))
}
function move(lng,lat){
 if(draft.value && !busy.value)Object.assign(draft.value,{longitude:lng,latitude:lat})
}
function back(){if(!busy.value && leave())emit('back')}
async function run(action){
 if(busy.value)return
 busy.value=true;error.value='';notice.value=''
 try{await action()}catch(e){error.value=e.message}finally{busy.value=false}
}
function show(data,snapshot=null){
 source.value=snapshot;proposals.value=null;checked.value=[];undoRows.value=[]
 picking.value=boxing.value=false
 batch.value.schedule.anchor=String(data.date_start).slice(0,10)
 library.value=data
 filter.value='all';keyword.value=''
 select(data.points[0]?.id||'')
}
function open(id){if(leave())run(async()=>show(await props.api(root+'/'+id)))}
const request=(method,data)=>({method,headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})
async function generate(snapshot){
 if(!snapshot?.work?.records || !snapshot.work.points)throw Error('请选择“岗位作业分析”导出的 JSON')
 const id=snapshot.work.libraryId
 const data=id&&!snapshot.separate?{...await props.api(root+'/'+id),reused:true}:await props.api(root,request('POST',snapshot))
 show(data,snapshot)
 notice.value=(data.reused?'已打开已有点位库':'已保存到数据库')+' · '+data.points.length+' 个位置 · '+snapshot.work.records.length+' 条原始停车记录'
 catalog.value=await props.api(root)
}
async function fromLocal(saved){
 if(!saved?.work)throw Error('作业版本不存在')
 const plan=saved.work.sourceId?await readPlan(saved.work.sourceId):null
 await generate({work:saved.work,meta:saved.meta,ownership:plan?.ownership})
}
function createLocal(){if(leave())run(async()=>fromLocal(await readWork(version.value)))}
function importFile(e){
 const f=e.target.files[0]
 e.target.value=''
 if(f&&leave())run(async()=>generate(JSON.parse(await f.text())))
}
function save(){
 run(async()=>{
  const id=selected.value
  library.value=await props.api(root+'/'+library.value.id+'/points/'+id,request('PUT',{settings:draft.value,revision:point.value.revision}))
  select(id);undoRows.value=[]
  notice.value='已保存位置设置，原方案快照保持不变'
 })
}
function download(){
 run(async()=>{
  const data=await props.api(root+'/'+library.value.id+'/snapshot')
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}))
  a.download='岗位作业分析-'+library.value.name+'.json';a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),1000)
 })
}
onMounted(()=>run(async()=>{
 try{local.value=(await listWork()).sort((a,b)=>b.time-a.time)}
 catch(e){error.value='历史版本读取失败，仍可打开数据库点位库或导入 JSON。'+e.message}
 version.value=local.value[0]?.id||''
 if(props.initial?.id){
  catalog.value=await props.api(root)
  show(await props.api(root+'/'+props.initial.id))
  return
 }
 if(props.initial){
  catalog.value=await props.api(root)
  return fromLocal(props.initial)
 }
 catalog.value=await props.api(root)
 if(catalog.value.length)show(await props.api(root+'/'+catalog.value[0].id))
}))
</script>
<style scoped>
.summary{flex-basis:100%;font-size:12px;color:#496483}
.library{color:#16385e;font-size:13px;overflow:auto;height:100%;padding:12px;background:#edf2f7}
details{margin:8px 0;cursor:pointer}.row{display:flex;align-items:center;gap:6px}
.library input[type=checkbox]{width:16px;height:16px;flex:none}
.source input[type=number]{width:76px}
header,.source,.filters,label{display:flex;align-items:center;gap:9px;flex-wrap:wrap}
header,.source,aside,.canvas{padding:14px;background:white;border:1px solid #dae3ed;border-radius:10px;min-width:0}
header,.source{margin-bottom:10px}h2{margin:0;font-size:18px}.stretch{flex:1}
.library :deep(input),.library :deep(select),.library button{font:inherit;border:1px solid #bfcee0;border-radius:6px;padding:7px 9px;min-width:0;max-width:100%;color:inherit;background:white}
.library button{cursor:pointer}.library .primary{color:white;background:#145fc4}.library button:disabled{opacity:.55}
main{display:grid;gap:10px;grid-template-columns:minmax(285px,1fr) minmax(360px,2fr) minmax(340px,1fr)}
aside{max-height:74vh;overflow:auto}.filters{position:sticky;top:-14px;background:white;padding:8px 0}.filters input{width:135px;flex:1}
.list button{display:grid;grid-template-columns:auto 1fr auto;align-items:center;width:100%;gap:8px;text-align:left;border:none;border-bottom:1px solid #e7eef5;padding:11px 4px;overflow-wrap:anywhere}
.list button:hover,.list .chosen{background:#ecf5ff;color:#145fc4}.code{font-size:12px;color:#1967c8}
small{display:block;color:#617995;line-height:1.7}form{display:grid;gap:9px}form header{padding:0;border:0;margin:0}
label{justify-content:space-between}label input,label select{width:55%}
[role=alert]{color:#a64404}[role=status]{color:#047857}
@media(max-width:1100px){main{grid-template-columns:1fr 1.5fr}.settings{grid-column:1/-1}}
</style>
