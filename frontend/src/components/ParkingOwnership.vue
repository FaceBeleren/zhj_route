<template>
 <section class="panel ownership">
  <div class="line">
   <strong>岗位蒙层 · 停车点归属</strong>
   <template v-if="result">
    <strong v-if="result.library">{{result.library.name}} · 作业点位库</strong>
    <select v-else v-model="mode" aria-label="蒙层来源" @change="resetSelection">
     <option v-if="result.parameters.routeId" value="source">使用来源岗位</option>
     <option value="other">另选岗位</option><option value="off">关闭蒙层</option>
    </select>
    <template v-if="mode==='other'">
     <input v-model.trim="keyword" placeholder="搜索蒙层公司" @input="clearCompany" />
     <select v-model="company" aria-label="蒙层公司" @change="loadJobs">
      <option value="">选择蒙层公司</option>
      <option v-for="c in choices" :key="c.id" :value="String(c.id)">{{c.depName}} · {{c.depCode}}</option>
     </select>
     <select v-model="job" aria-label="蒙层岗位" :disabled="!company" @change="loadTarget">
      <option value="">选择蒙层岗位</option>
      <option v-for="j in jobs" :key="j.id" :value="String(j.id)">{{j.routeName}} · {{j.id}}</option>
     </select>
    </template>
    <span v-if="loading">正在加载…</span>
    <template v-if="target">
     <label v-if="!result.library">归属半径 <input type="number" min="1" max="5000" :value="target.radius" @change="changeNumber('radius',$event)" /> 米</label>
     <label v-if="!result.library">距离差 ≤ <input type="number" min="0" max="5000" :value="target.gap" @change="changeNumber('gap',$event)" /> 米待确认</label>
     <button v-if="!active" class="primary" @click="emit('view','ownership')">查看归属地图</button>
    </template>
   </template>
   <span class="grow"></span>
   <details><summary style="cursor:pointer">历史版本（{{plans.length}}）</summary>
   <label v-if="source"><input type="checkbox" v-model="allHistory">全部岗位</label>
   <select v-model="planId" aria-label="历史版本">
    <option value="">选择分析记录</option>
    <option v-for="s in shownPlans" :key="s.id" :value="s.id">{{s.local?"仅本机 · ":""}}{{s.kind==="结论"?"点位归属结果":"草稿"}} · {{s.name}} {{s.endDate||""}} · {{new Date(s.time).toLocaleString()}}</option>
   </select>
   <button :disabled="!planId || locked || saving" @click="restore">打开记录</button>
   <button :disabled="saving || locked" @click="migrate">迁移本机历史到数据库</button>
   </details>
   <button v-if="shownPlans.length" :disabled="saving||locked" @click="planId=shownPlans[0].id;restore()">继续最近一次分析 · {{shownPlans[0].name}}</button>
  </div>
  <template v-if="result">
   <div class="line">
    <span class="grow">{{target?target.name+' · '+model.parents.length+' 个岗位点':'未启用归属'}}　{{result.parameters.carCodes.join('、')}} · {{result.parameters.startDate}} 至 {{result.parameters.endDate}}</span>
    <button :disabled="!target?.undo.length || locked" @click="undo">撤销调整</button>
    <input v-model.trim="name" placeholder="方案名称（可选）" />
    <button :disabled="locked || saving || loading" @click="save(false)">保存分析草稿</button>
    <button  :disabled="!target || locked || saving || loading" @click="save(true)">保存归属结果</button>
    <button class="primary" :disabled="!target || locked || saving || loading" @click="report&&!dirty?emit('work',report.id):save(true,true)">{{result.library?'进入作业分析':'临时分析与试排'}} →</button>

    <button v-if="report" @click="showReport=!showReport">{{showReport?'收起':'查看'}}已存结论</button>
   </div>
   <p v-if="target && !target.rows.length" class="warn">没有加载到规划点，可改选岗位或新建分析点。</p>
   <p v-if="result?.library">W 为库内位置。Q 为候选距离差不超过 5 米、与标黑范围重叠或用途待确认的记录。P 和 U 为未匹配停车聚类，可手动归属。</p>
   <p v-else-if="target">P 热点和 U 低频点均参与。半径内按直线距离建议，前两名距离过近留待确认。修改半径自动重算，保留人工调整。仅凭距离无法确认同一小区。</p>
   <p v-if="model?.review.length" class="warn">有 {{model.review.length}} 项调整无法匹配当前事件或点位，已暂停应用，请复核。<button @click="discard">清理失效调整</button></p>
  </template>
  <p v-else>可从历史版本打开已有分析。新分析完成后可另选跨公司岗位，独立于来源流水。</p>
  <p v-if="result">自动保存分析进度。试排不建库，只有确认建库或更新时才写入作业点位库。</p>
  <p v-if="message || (active && model)" style="min-height:20px" class="warn" role="status">{{message}}</p>
  <details v-if="target && (target.edits.points.length || model.review.length)">
   <summary>新增分析点与待复核调整</summary>
   <div v-for="p in target.edits.points" :key="p.key" class="line">{{p.name}} · {{p.longitude.toFixed(6)}}, {{p.latitude.toFixed(6)}} <button @click="rename(p)">修改名称</button></div>
   <div v-for="key in model.review" :key="key" class="line">{{reviewLabel(key)}}</div>
  </details>
  <section v-if="report && showReport" class="report">
   <div class="line"><strong>停车归属结果 · {{report.name}}</strong><button @click="download">导出完整方案 JSON</button></div>
   <p>{{report.targetName}} · 统计整个分析期，含未逐日检查的记录。按事件去重，每个岗位点的停车天数按自然日去重。停车次数不等于收运次数。</p>
   <p>{{report.points.filter(p=>!p.added).length}} 个原岗位点，{{report.points.filter(p=>p.added).length}} 个新增点，{{report.points.filter(p=>!p.count).length}} 个暂无归属记录。{{report.records.length}} 条停车事件，其中人工补入 {{report.records.filter(i=>i.supplement).length}} 条。</p>
   <div class="line"><span v-for="s in ['auto','manual','pending','none','skip']" :key="s" :style="{color:states[s][1]}">{{states[s][0]}} {{report.counts[s]}} 次</span></div>
   <p v-if="report.failed || report.review.length" class="warn">{{report.failed}} 个车辆日查询失败，{{report.review.length}} 项调整待复核。</p>
   <div class="scroll"><table><thead><tr><th>岗位点</th><th>来源</th><th>实际停车位置</th><th>天数</th><th>停车次数</th><th>累计分钟</th></tr></thead>
    <tbody><tr v-for="p in report.points" :key="p.key"><td>{{p.name}}</td><td>{{p.added?'新增':'原岗位'}}</td><td>{{p.locations.join('、') || '暂无停车证据'}}</td><td>{{p.dayCount}}</td><td>{{p.count}}</td><td>{{p.minutes.toFixed(1)}}</td></tr></tbody></table></div>
   <details><summary>待确认、未归属和非收运记录</summary><div class="scroll"><p v-for="r in report.records.filter(i=>!i.parent)" :key="r.eventId">{{r.day}} · {{r.carCode}} · {{r.location}} · {{states[r.state][0]}}</p></div></details>
  </section>
  <template v-if="active && model">
   <div class="line filters">
    <label><input type="checkbox" v-model="showParents" />岗位点</label>
    <label v-for="(s,id) in states" :key="id" :style="{color:s[1]}"><input type="checkbox" v-model="visible" :value="id" />{{s[0]}} {{model.locations.filter(g=>g.state===id).length}}</label>
    <label><input type="checkbox" v-model="low" />显示 U 低频点</label>
    <button @click="pendingOnly">仅看待处理</button>
    <button @click="clearFilters">显示全部状态</button>
   </div>
   <div class="tools">
    <div class="line">
     <div class="modes" role="group" aria-label="地图操作">
      <button v-for="(title,id) in tools" :key="id" :aria-pressed="tool===id" :disabled="blocked" @click="setTool(id)">{{title}}</button>
     </div>
     <button v-if="tool==='batch'" :class="{primary:boxing}" :aria-pressed="boxing" @click="boxing=!boxing">{{boxing?'取消框选':'矩形框选'}}</button>
     <select v-if="['batch','assign'].includes(tool)" v-model="goal" aria-label="目标岗位点">
      <option value="">点绿色方块或选择岗位点</option>
      <option v-for="p in model.parents" :key="p.key" :value="p.key">{{p.name}} · {{p.key}}</option>
     </select>
     <span class="grow"></span>
     <button :disabled="blocked || !target.undo.length" title="Ctrl + Z" @click="undo">撤销上一步</button>
     <button v-if="tool!=='browse'" @click="exitTool">完成</button>
    </div>
    <div v-if="tool==='black'" class="line batch">
     <strong>批量标黑未归属点</strong>
     <select v-model="skipMode" aria-label="未归属点停车次数" @change="notice=''">
      <option value="all">全部未归属</option>
      <option value="5">停车少于 5 次</option>
      <option value="10">停车少于 10 次</option>
      <option value="custom">自定义次数</option>
     </select>
     <label v-if="skipMode==='custom'">停车少于 <input v-model.number="skipCustom" type="number" min="1" step="1" aria-label="停车次数上界（不含）" @input="notice=''"> 次</label>
     <button class="primary" :disabled="blocked||!skipCandidates.length" @click="adjust(skipCandidates,'skip')">一键标黑（{{skipCandidates.length}} 处）</button>
     <small>仅处理未归属点，含低频和隐藏点，不受列表搜索影响。可一步撤销。</small>
    </div>
    <div v-if="tool==='batch'" class="line batch">
     <strong>已选 {{picked.length}} 处 · {{picked.reduce((n,g)=>n+g.count,0)}} 次停车</strong>
     <button class="primary" :disabled="blocked || !goal || !picked.length" @click="adjust(picked,'manual')">确认归属</button>
     <button :disabled="blocked || !picked.length" @click="adjust(picked,'skip')">标记非收运</button>
     <button :disabled="blocked || !canRestore" @click="adjust(picked,'restore')">恢复标黑前归属</button>
     <button :disabled="blocked || picked.length<2" @click="startMerge">合并停车位置</button>
     <button @click="checked=[]">清空选择</button>
    </div>
    <p v-if="tool!=='browse'" role="status">{{notice || '整组操作保留单次调整，Esc 退出，Ctrl + Z 撤销。'}}</p>
   </div>
   <dialog ref="mergeDialog">
    <form @submit.prevent="mergeSelected">
     <h3>合并 {{picked.length}} 个停车位置</h3>
     <label>保留位置
      <select v-model="keep" required aria-label="保留位置">
       <option value="">选择保留的位置</option>
       <option v-for="g in picked" :key="g.id" :value="g.id">{{g.id}} · {{model.byKey.get(g.parent)?.name || states[g.state][0]}} · {{g.count}} 次</option>
      </select>
     </label>
     <p>所有记录合成一个位置，按合并后的停车坐标重算中心。整组归属以保留位置为准，已有单次调整保留。若只想共用一个岗位点，请取消后使用“确认归属”。</p>
     <p class="warn" v-if="picked.some(g=>g.events[0].supplement)">补入记录请单独调整，不参与位置合并。</p>
     <div class="line"><button type="button" @click="mergeDialog.close()">取消</button><button class="primary" :disabled="blocked || !keep || picked.some(g=>g.events[0].supplement)">确认合并</button></div>
    </form>
   </dialog>
   <div class="layout">
    <ParkingMap ref="map" ownership :groups="shown" :selected="location" :plan="showParents?mappable:[]" :parent-key="goal || parent" :hint="hint" :boxing="boxing" :checked="checked" @box="addBox" :extent="model.locations.concat(mappable)"
     :raw="current?.events || []" :radius="result.parameters.radius" :links="links" @select="selectGroup" @parent="selectParent" @clear-selection="resetSelection();goal=''" />
    <div class="side">
     <div class="line">
      <button :class="{primary:tab==='parents'}" @click="tab='parents';parent=''">岗位点 {{model.parents.length}}</button>
      <button :class="{primary:tab==='groups'}" @click="tab='groups';parent=''">停车位置 {{shown.length}}</button>
      <input v-model.trim="search" placeholder="查名称或编号" />
     </div>
     <div v-if="parent" class="line"><strong>{{model.byKey.get(parent)?.name}}</strong><button @click="resetSelection">取消筛选</button></div>
     <div v-if="tab==='parents'" class="scroll">
      <button v-for="p in parentRows" :key="p.key" class="row" @click="selectParent(p.key,true)">
       <span>{{p.name}} {{p.key.startsWith('new:')?'· 新增':''}}{{validPoint(p)?'':' · 缺坐标'}}</span><small>{{p.locations.size}} 个位置 · {{p.count}} 次</small>
      </button>
     </div>
     <template v-else>
      <div v-if="checked.length && tool==='browse'" class="line"><button @click="editGroups(checked)">批量归属 / 新建点（{{checked.length}}）</button><button @click="checked=[]">清空</button></div>
      <div class="scroll">
       <div v-for="g in groupRows" :key="g.id" class="line" :class="{selected:g.id===location || checked.includes(g.id)}">
        <input v-if="tool==='browse' || tool==='batch'" type="checkbox" :aria-label="'勾选'+g.id" v-model="checked" :value="g.id" />
        <button class="row grow" @click="selectGroup(g.id,true)">
         <b :style="{color:g.color}">{{g.id}} · {{states[g.state][0]}}</b><span>{{model.byKey.get(g.parent)?.name}}</span><small>{{g.dayCount}} 天 · {{g.count}} 次</small>
        </button>
       </div>
       <p v-if="!groupRows.length">当前筛选下没有停车位置。</p>
      </div>
     </template>
     <div v-if="current" class="card">
      <div class="line"><strong>{{current.id}} · {{current.dayCount}} 天 / {{current.count}} 次</strong><button class="primary" @click="editGroups([current.id])">调整归属</button></div>
      <p>当前 {{states[current.state][0]}} {{model.byKey.get(current.parent)?.name}} · {{current.changed?'已调整分组':'原始分组'}}</p>
      <p v-if="current.recommendation.conflict">同时命中标黑点 {{current.recommendation.conflict}}</p>
      <p>半径内候选 {{current.recommendation.candidates.length || '无'}}</p>
      <div class="candidates"><button v-for="c in current.recommendation.candidates" :key="c.key" @click="editGroups([current.id],c.key)">{{c.name}} · {{c.distance.toFixed(1)}} 米</button></div>
     </div>
    </div>
   </div>
   <div v-if="current" class="scroll">
    <table><thead><tr><th>日期</th><th>车辆</th><th>起止时间</th><th>归属</th><th>调整</th></tr></thead>
     <tbody><tr v-for="e in current.events" :key="e.eventId">
      <td><button @click="emit('day',parkingViewDay(e,result.parameters))">{{e.day}} ↗</button></td><td>{{e.carCode}}</td><td>{{clock(e.startTime)}} – {{clock(e.endTime)}}</td>
      <td>{{label(e)}}</td><td><button @click="editEvent(e)">调整本次</button></td>
     </tr></tbody></table>
   </div>
  </template>
  <dialog ref="dialog" @close="editing=null">
   <form v-if="editing && model" @submit.prevent="apply">
    <h3>{{editing.event?'调整停车记录':'调整停车位置'}} · {{editing.groups.map(g=>g.id).join('、')}}</h3>
    <p v-if="editing.groups.length===1">{{editing.groups[0].dayCount}} 天 · {{editing.groups[0].count}} 次 · 当前{{states[editing.groups[0].state][0]}} {{model.byKey.get(editing.groups[0].parent)?.name}}</p>
    <p v-if="editing.event">{{editing.event.day}} · {{editing.event.carCode}} · {{clock(editing.event.startTime)}}　{{label(editing.event)}}</p>
    <p class="warn" v-if="editing.event?.excludedReason">原未计入（{{editing.event.excludedReason}}）。确认归属将按该记录原时长补入本方案，不改变原停车统计。</p>
    <label v-if="editing.event && editing.groups.length">范围
     <select v-model="scope"><option value="single">仅本次</option><option value="day">该位置当天（按分析班次）</option><option value="group">整个统计期该位置</option></select>
    </label>
    <label>操作
     <select v-model="action" aria-label="调整操作">
      <option value="manual">确认 / 改挂到岗位点</option><option value="new">新建并归属分析点</option>
      <option v-if="!editing.event?.excludedReason" value="none">解除归属</option><option value="skip">非收运停靠</option>
      <option value="reset">{{scope==='group'?'恢复自动归属':'取消单次调整'}}</option>
      <option v-if="editing.groups.length && !editing.groups.some(g=>g.events[0].supplement)" value="move">移入其他停车聚类</option>
     </select>
    </label>
    <template v-if="action==='manual'">
     <input v-model.trim="query" placeholder="搜索岗位点，可跨半径指定" />
     <select v-model="dest" required aria-label="选择父点"><option value="">选择岗位点</option>
      <option v-for="c in destinations" :key="c.key" :value="c.key">{{c.name}} · {{c.key}} · {{Number.isFinite(c.distance)?c.distance.toFixed(1)+' 米':'缺坐标'}}</option>
     </select>
    </template>
    <input v-if="action==='new'" v-model.trim="newName" required maxlength="80" placeholder="输入新点名称，仅存入本方案" />
    <template v-if="action==='move'">
     <select v-model="moveTo" required aria-label="目标聚类"><option value="">选择目标停车聚类</option>
      <option v-for="g in moveChoices" :key="g.id" :value="g.id">{{g.id}} · {{meters(anchor,g).toFixed(1)}} 米 · {{g.count}}次</option>
     </select>
     <p>仅修正本方案的分组。目标组沿用其归属，单次例外保留，原聚类不变。</p>
    </template>
    <p v-else-if="scope==='group'">整组调整保留已有的单次例外。</p>
    <p v-if="action==='new'">新点采用所选记录的平均坐标，参与本方案的距离建议，可能改变附近位置的自动归属。</p>
    <div class="line"><button type="button" @click="dialog.close()">取消</button><button class="primary">确认调整</button></div>
   </form>
  </dialog>
 </section>
</template>
<script setup>
import {libraryRows} from '../workMatching.js'
import {computed,nextTick,ref,watch,onMounted,onBeforeUnmount} from 'vue'
import ParkingMap from './ParkingMap.vue'
import {parkingViewDay} from '../parkingViews.js'
import {states,blankEdits,buildOwnership,validPoint,center,meters,moveEvents,conclusion,adjustLocations,mergeLocations,unassignedForSkip} from '../parkingOwnership.js'
import {listPlans,storePlan,readPlan,newId,migrateLocal} from '../parkingLibrary.js'

const props=defineProps({api:Function,companies:Array,result:Object,sourcePoints:Array,sourceName:String,
  active:Boolean,locked:Boolean,snapshot:Function})
const emit=defineEmits(['view','restore','day','work'])
const clone=v=>JSON.parse(JSON.stringify(v))
const clock=t=>new Date(t).toLocaleTimeString('zh-CN',{hour12:false,timeZone:'Asia/Shanghai'})
const mode=ref('source'),keyword=ref(''),company=ref(''),jobs=ref([]),job=ref('')
const cache=ref({}),loading=ref(false),message=ref(''),name=ref(''),sourceKey=ref('')
const choices=computed(()=>props.companies.filter(c=>(c.depName+' '+c.depCode).includes(keyword.value)))
const source=computed(()=>props.result?.parameters)
const targetId=computed(()=>props.result?.library?.route_id || (mode.value==='source'?source.value?.routeId:mode.value==='other'?job.value:''))
const target=computed(()=>props.result && cache.value[targetId.value])
const model=computed(()=>target.value?buildOwnership(props.result,target.value):null)
const makeTarget=(id,name,rows)=>({id,name,unitId:id===source.value.routeId?source.value.unitId:company.value,rows,radius:100,gap:20,edits:blankEdits(),undo:[]})
let request=0
function resetSelection(){
  parent.value='';location.value='';checked.value=[];search.value=''
}
function clearCompany(){
  request++; loading.value=false;company.value='';jobs.value=[];job.value='';resetSelection()
}
async function loadJobs(){
  const current=++request
  job.value='';jobs.value=[];resetSelection()
  loading.value=!!company.value
  if (!company.value) return
  try {
    const data=await props.api('/api/companies/'+company.value+'/routes?dataType=1')
    if (current===request) jobs.value=data
  } catch(e){if(current===request)message.value=e.message}
  finally {if(current===request)loading.value=false}
}
async function loadTarget(){
  const id=job.value,current=++request
  resetSelection()
  loading.value=false
  if (!id || cache.value[id]) return
  loading.value=true
  try {
    const rows=await props.api('/api/routes/'+id+'/plan-points')
    const j=jobs.value.find(j=>String(j.id)===id)
    if (current===request && j) cache.value[id]=makeTarget(id,j.unitName+' · '+j.routeName+' #'+id,rows)
  } catch(e){if(current===request)message.value=e.message}
  finally {if(current===request)loading.value=false}
}
function changeNumber(field,event){
  const input=event.target
  if (input.value && input.validity.valid) {target.value[field]=+input.value;dirty.value=true;showReport.value=false;message.value='已按新距离重算，人工调整保留。'}
  input.value=target.value[field]
}
watch(()=>props.result,r=>{
  resetSelection()
  if (r && report.value && !saving.value) {report.value=null;dirty.value=true;message.value="停车结果已变化，请重新生成结论。"}
  if (!r) {request++;loading.value=false;report.value=null;return}
  const {unitId,routeId,carCodes,startDate,endDate}=r.parameters
  const key=JSON.stringify([unitId,routeId,[...carCodes].sort(),startDate,endDate,...(r.library?[r.library.id]:[])])
  if (key!==sourceKey.value) {
    const previous=sourceKey.value
    dirty.value=false;sourceKey.value=key;cache.value={};clearCompany();keyword.value='';name.value=''
    mode.value=routeId?'source':'off'
    if (previous) message.value='来源或日期已变更，新批次未继承旧归属。'
  }
  if(r.library){
    const l=r.library,id=l.route_id
    mode.value='source'
    if(cache.value[id]?.libraryId!==l.id)cache.value[id]={...makeTarget(id,l.name,libraryRows(l)),unitId:l.unit_id,libraryId:l.id}
    else cache.value[id].rows=libraryRows(l)
    return
  }
  if (routeId && !cache.value[routeId]) cache.value[routeId]=makeTarget(routeId,props.sourceName,props.sourcePoints)
  else if (routeId && props.sourcePoints.length) cache.value[routeId].rows=props.sourcePoints
  if (mode.value==='other' && job.value && !target.value) loadTarget()
})
watch(target,t=>{
  resetSelection()
  if (!saving.value) {report.value=null;showReport.value=false}
  if (!t && props.active) emit('view','hotspot')
})

const showParents=ref(true),low=ref(true),visible=ref(Object.keys(states)),map=ref(null)
const tab=ref('groups'),parent=ref(''),location=ref(''),search=ref(''),checked=ref([])
const mappable=computed(()=>model.value.parents.filter(validPoint))
const shown=computed(()=>model.value.locations.filter(g=>visible.value.includes(g.state) && (low.value || !g.low)))
const current=computed(()=>shown.value.find(g=>g.id===location.value))
const parentRows=computed(()=>model.value.parents.filter(p=>(p.name+p.key).includes(search.value)))
const groupRows=computed(()=>shown.value.filter(g=>(!parent.value || g.items.some(i=>i.parent===parent.value)) &&
  (g.id.includes(search.value.toUpperCase()) || g.items.some(i=>i.name.includes(search.value)))))
const tools={browse:'浏览',batch:'批量选择',assign:'快速归属',black:'快速标黑'}
const tool=ref('browse'),goal=ref(''),notice=ref(''),boxing=ref(false),keep=ref(''),mergeDialog=ref(null)
const blocked=computed(()=>props.locked || loading.value || saving.value)
const skipMode=ref('all'),skipCustom=ref(5)
const skipCandidates=computed(()=>unassignedForSkip(model.value.locations,target.value.edits,
 skipMode.value==='all'?null:skipMode.value==='custom'?skipCustom.value:Number(skipMode.value)))
const picked=computed(()=>shown.value.filter(g=>checked.value.includes(g.id)))
const canRestore=computed(()=>picked.value.some(g=>target.value.edits.groups[g.key]?.state==='skip'))
const hint=computed(()=>{
 if(boxing.value)return '拖动框选可见停车点，松开后可继续点选增减'
 if(tool.value==='batch')return '点击圆点增减选择，点击绿色方块指定父点'
 if(tool.value==='black')return '点击圆点标记为非收运，再点灰色位置恢复'
 if(tool.value==='assign')return goal.value?'点击停车位置归属到「'+model.value.byKey.get(goal.value)?.name+'」，点绿色方块换目标':'先选绿色岗位点，再连续点击停车位置'
 return ''
})
function setTool(id){
 tool.value=id;goal.value='';boxing.value=false;notice.value=''
 const retained=id==='batch'?checked.value:[]
 resetSelection()
 checked.value=retained
 if(id==='assign' || id==='batch')showParents.value=true
 tab.value='groups'
}
function exitTool(){setTool('browse')}
watch([target,()=>props.result,()=>props.active],()=>{
 exitTool()
 mergeDialog.value?.close()
})
function pendingOnly(){
 notice.value=''
 clearFilters()
 visible.value=['none','pending','mixed']
}
function addBox(ids){
 if(!boxing.value || blocked.value)return
 checked.value=[...new Set([...checked.value,...ids])]
 boxing.value=false
 notice.value=ids.length?'':'框内没有可见停车点'
}
function adjust(groups,action){
 if(blocked.value || !groups.length || (action==='manual' && !model.value.byKey.has(goal.value)))return
 const edits=clone(target.value.edits)
 const {changed,protectedCount}=adjustLocations(edits,groups,action,goal.value)
 if(changed)commitEdits(edits)
 const verb={manual:'归属',skip:'标黑',restore:'恢复'}[action]
 notice.value=(changed?'已'+verb+' '+changed+' 个位置':'没有可更改的位置')+
   (protectedCount?'，保留 '+protectedCount+' 条单次调整或补入记录，可在浏览模式逐条修改。':'')
}
function startMerge(){
 if(picked.value.length<2)return
 keep.value=''
 mergeDialog.value.showModal()
}
function mergeSelected(){
 if(blocked.value)return
 const edits=clone(target.value.edits)
 if(!mergeLocations(model.value,edits,picked.value,keep.value))return
 mergeDialog.value.close()
 commitEdits(edits)
 notice.value='已合并到 '+keep.value+'，单次调整已保留。'
}
function shortcut(e){
 if(!props.active || !target.value || blocked.value || dialog.value?.open || mergeDialog.value?.open ||
    e.target.closest?.('input:not([type=checkbox]),textarea,[contenteditable=true]'))return
 if(e.key==='Escape' && tool.value!=='browse'){
   if(boxing.value)boxing.value=false
   else exitTool()
 }else if((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase()==='z' &&
    (tool.value!=='browse' || e.target.closest?.('.ownership')) && target.value.undo.length){
   e.preventDefault()
   if(!e.repeat)undo()
 }
}
onMounted(()=>window.addEventListener('keydown',shortcut))
onBeforeUnmount(()=>window.removeEventListener('keydown',shortcut))
const links=computed(()=>{
  if (!showParents.value) return []
  const lines=[]
  for (const g of shown.value) {
    for (const key of new Set(g.items.map(i=>i.parent))) {
      const p=model.value.byKey.get(key)
      if (p && validPoint(p) && (parent.value===key || goal.value===key || g.id===location.value)) lines.push({p,g})
    }
  }
  return lines
})
function clearFilters(){
  low.value=true;showParents.value=true;visible.value=Object.keys(states);resetSelection()
}
watch([visible,low],resetSelection,{flush:'sync'})
function selectParent(key,focus=false){
  if(tool.value!=='browse'){
    if(tool.value!=='black'){goal.value=key;notice.value='';boxing.value=false}
    return
  }
  clearFilters();tab.value='groups';parent.value=key
  if (focus) nextTick(()=>map.value?.focusParent(key))
}
function selectGroup(id,focus=false){
  if(tool.value!=='browse'){
    if(blocked.value)return
    const g=shown.value.find(g=>g.id===id)
    if(!g)return
    notice.value=''
    if(tool.value==='batch'){
      checked.value=checked.value.includes(id)?checked.value.filter(k=>k!==id):[...checked.value,id]
    }else if(tool.value==='black'){
      adjust([g],target.value.edits.groups[g.key]?.state==='skip'?'restore':'skip')
    }else if(goal.value)adjust([g],'manual')
    else notice.value='请先选择目标岗位点。'
    return
  }
  tab.value='groups';location.value=id;search.value=''
  if (!model.value.byKey.get(parent.value)?.locations.has(id)) parent.value=''
  if (focus) map.value?.focusHotspot(id)
}
function label(e){
  const i=model.value?.byEvent.get(e.eventId)
  return i ? [states[i.state][0],i.name,i.supplement?'补入':''].filter(Boolean).join(' · ') : '未计入'
}
const dialog=ref(null),editing=ref(null),scope=ref(''),action=ref(''),dest=ref(''),moveTo=ref(''),query=ref(''),newName=ref('')
const anchor=computed(()=>editing.value.event || editing.value.groups[0])
const destinations=computed(()=>model.value.parents.filter(p=>(p.name+p.key).includes(query.value))
  .map(p=>({...p,distance:validPoint(p)?meters(anchor.value,p):Infinity})).sort((a,b)=>a.distance-b.distance))
const moveChoices=computed(()=>model.value.locations.filter(g=>!editing.value.groups.includes(g) && !g.events[0].supplement)
  .sort((a,b)=>meters(anchor.value,a)-meters(anchor.value,b)))
function openEditor(groups,event,key){
  editing.value={groups,event}
  scope.value=event?'single':'group';action.value='manual';newName.value='';query.value='';moveTo.value=''
  dest.value=key || (groups.length===1?groups[0].parent:'')
  dialog.value.showModal()
}
function editGroups(ids,key){
  const groups=model.value.locations.filter(g=>ids.includes(g.id))
  if (groups.length===1 && groups[0].events[0].supplement) return editEvent(groups[0].events[0])
  if (groups.length) openEditor(groups,null,key)
}
function editEvent(e){
  const item=model.value.byEvent.get(e.eventId)
  const group=model.value.locations.find(g=>g.id===item?.location)
  openEditor(e.excludedReason || !group?[]:[group],e,item?.parent)
}
const dirty=ref(false)
function change(fn){
  const edits=clone(target.value.edits)
  fn(edits)
  commitEdits(edits)
}
function commitEdits(edits){
  const t=target.value
  boxing.value=false
  t.undo.push(t.edits)
  if (t.undo.length>30) t.undo.shift()
  t.edits=edits;dirty.value=true;checked.value=[]
  message.value='调整尚未保存，可随时保存草稿或生成结论。'
  showReport.value=false
}
function undo(){
  if(blocked.value || !target.value?.undo.length)return
  notice.value='已撤销上一步'
  boxing.value=false
  target.value.edits=target.value.undo.pop()
  dirty.value=true;resetSelection();showReport.value=false;message.value='已撤销上一次调整。'
}
function reviewLabel(key){
  const edits=target.value.edits
  const op=edits.groups[key] || edits.singles[key]
  const ids=key.split(',')
  const positions=new Set(ids.map(id=>model.value.byEvent.get(id)?.location).filter(Boolean))
  const action=op?(model.value.byKey.get(op.parent)?.name || states[op.state][0]):'分组调整'
  return action+' · 原 '+ids.length+' 条事件 · '+(positions.size?'现涉及 '+[...positions].join('、'):'本次结果未包含')

}
function discard(){
  change(edits=>{
    for (const key of model.value.review) {
      delete edits.groups[key];delete edits.singles[key];delete edits.moves[key]
    }
  })
}
function rename(p){
  const value=window.prompt('分析点名称',p.name)?.trim()
  if (value) change(edits=>{edits.points.find(i=>i.key===p.key).name=value})
}
function apply(){
  const {event,groups}=editing.value
  const day=e=>parkingViewDay(e,props.result.parameters)
  const rows=scope.value==='single'?[event]:groups.flatMap(g=>g.events).filter(e=>scope.value!=='day'|| day(e)===day(event))
  if (action.value==='new' && !newName.value || action.value==='manual' && !destinations.value.some(p=>p.key===dest.value)) return
  change(edits=>{
    if (action.value==='move') {
      moveEvents(model.value,edits,rows.map(e=>e.eventId),moveTo.value)
      location.value=moveTo.value
      return
    }
    const create=action.value==='new'
    const decision={state:create?'manual':action.value,parent:action.value==='manual'?dest.value:''}
    if (create) {
      decision.parent='new:'+Date.now()
      edits.points.push({key:decision.parent,name:newName.value,...center(rows)})
    }
    const update=(dict,key)=>{
      if (action.value==='reset') delete dict[key]
      else dict[key]=decision
    }
    if(scope.value==='group' && action.value==='skip'){
      adjustLocations(edits,groups.filter(g=>!g.events[0].supplement),'skip')
      for(const g of groups.filter(g=>g.events[0].supplement))update(edits.singles,g.events[0].eventId)
    }
    else if (scope.value==='group') for (const g of groups) {
      if (g.events[0].supplement) update(edits.singles,g.events[0].eventId)
      else update(edits.groups,g.key)
    }
    else for (const e of rows) update(edits.singles,e.eventId)
  })
  dialog.value.close();parent.value=''
}

const plans=ref([]),planId=ref(''),saving=ref(false),report=ref(null),showReport=ref(false)
const allHistory=ref(false)
const shownPlans=computed(()=>plans.value.filter(m=>!source.value||allHistory.value||
 (String(m.routeId)===String(source.value.routeId)&&String(m.unitId)===String(source.value.unitId)&&m.cars===source.value.carCodes.slice().sort().join('、'))||
 (m.routeId==null&&source.value.carCodes.some(car=>m.name.includes(car)))))
async function migrate(){
  if(!confirm('将本机停车分析和作业方案上传到共享数据库，保留本机原件。继续？'))return
  saving.value=true
  try{message.value=await migrateLocal(s=>message.value=s);await refresh()}
  catch(e){message.value='迁移未完成，可重试。'+e.message}
  finally{saving.value=false}
}
async function refresh(){
  try {plans.value=(await listPlans()).sort((a,b)=>b.time-a.time)}
  catch(e){message.value='无法读取分析记录：'+e.message}
}
refresh()
let timer,autoId='auto-'+newId(),generation=0
watch(sourceKey,()=>{autoId='auto-'+newId();clearTimeout(timer)},{flush:'sync'})
watch([()=>target.value?.edits,()=>target.value?.radius,()=>target.value?.gap,name,mode,job,()=>props.result],()=>{
  generation++
  clearTimeout(timer)
  if(saving.value||!props.result)return
  if(dirty.value)report.value=null
  timer=setTimeout(()=>{if(!saving.value&&!props.locked&&!loading.value&&props.result)save(false,false,true)},1800)
},{deep:false})
onBeforeUnmount(()=>clearTimeout(timer))
async function save(final,go=false,auto=false){
  clearTimeout(timer)
  if(!auto){generation++;saving.value=true}
  const current=generation
  try {
    const time=Date.now(),id=auto?autoId:newId()
    const title=name.value || source.value.carCodes.join('、')+' '+source.value.startDate+' '+(target.value?.name || '')
    const meta={time,id,auto,name:title,unitId:source.value.unitId,routeId:source.value.routeId,cars:source.value.carCodes.slice().sort().join('、'),startDate:source.value.startDate,endDate:source.value.endDate,kind:final?'结论':'草稿'}
    const summary=final?{...conclusion(model.value),targetId:targetId.value,targetName:target.value.name,name:title,failed:props.result.failedVehicleDays,id}:null
    const data=clone({meta,summary,source:props.snapshot(),ownership:{mode:mode.value,keyword:keyword.value,
      company:company.value,jobs:jobs.value,job:job.value,cache:cache.value,key:sourceKey.value,name:name.value}})
    const status=await storePlan(meta,data)
    if(current!==generation)return
    if(auto){
      dirty.value=false
      message.value='草稿 · '+status
      await refresh()
      return
    }
    dirty.value=false;report.value=summary;showReport.value=final;planId.value=id
    message.value=status
    if(go)emit('work',id)
    await refresh()
  } catch(e){message.value='保存失败，请保留当前页面：'+e.message}
  finally{if(!auto)saving.value=false}
}
async function restore(){
  if (dirty.value && !confirm('当前调整尚未保存，确定打开其他方案？')) return
  saving.value=true
  try {
    clearTimeout(timer);generation++
    const data=await readPlan(planId.value)
    const o=data.ownership
    request++;loading.value=false
    sourceKey.value=o.key;cache.value=o.cache;company.value=o.company;jobs.value=o.jobs
    job.value=o.job;keyword.value=o.keyword;mode.value=o.mode;name.value=o.name
    emit('restore',data.source)
    await nextTick()
    report.value=data.summary;showReport.value=!!data.summary;dirty.value=false
    message.value='已打开历史版本，可继续调整并另存新版本。'
  } catch(e){message.value='打开失败：'+e.message}
  finally{saving.value=false}
}
async function download(){
  const data=await readPlan(report.value.id)
  const url=URL.createObjectURL(new Blob([JSON.stringify(data)],{type:'application/json'}))
  const a=document.createElement('a');a.href=url;a.download=report.value.name+'.json';a.click()
  setTimeout(()=>URL.revokeObjectURL(url),1000)
}
defineExpose({editEvent,editGroups,label,model,mappable,dirty})
</script>
<style scoped>
.ownership{padding:16px;min-width:0;font-size:13px;color:#334155}
.line,.filters{display:flex;align-items:center;flex-wrap:wrap;gap:8px}
.line+.line,.filters,.layout,details,.report{margin-top:12px}
.grow{flex:1}
.ownership p{font-size:12px;color:#64748b;margin:9px 0;line-height:1.6}
.ownership .warn{color:#a16207}
.ownership select,.ownership input:not([type=checkbox]){border:1px solid #cbd5e1;padding:6px;border-radius:6px;min-width:0;max-width:265px;font-size:13px;height:34px;background:white;color:inherit}
.ownership input:not([type=checkbox]){width:145px}
.ownership input[type=number]{width:70px}
.ownership input[type=checkbox]{width:auto;vertical-align:middle}
.ownership button{font-size:13px;padding:7px 10px;border-radius:6px}
.ownership button.primary{background:#1565c0;color:white}
.filters,.report,.card{background:#f1f6fc;border-radius:8px;padding:12px}
.tools{margin:10px 0;padding:8px 0}
.tools .modes{display:flex;gap:3px;padding:3px;border-radius:8px;background:#eaf1fa;flex-wrap:wrap}
.tools .modes button{background:transparent;color:#335476;border:0}
.tools .modes button[aria-pressed=true]{background:#155db5;color:white}
.tools .batch{margin-top:8px}
.tools p{margin:6px 0 0;color:#155db5}
.layout{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(380px,1fr);gap:14px}
.side{min-width:0}
.scroll,.candidates{max-height:330px;overflow:auto;margin-top:10px}
.candidates{max-height:85px}
.ownership button.row{display:flex;align-items:center;justify-content:space-between;gap:6px;min-width:0;width:100%;white-space:normal;text-align:left;background:transparent;border:0;border-bottom:1px solid #e2e8f0}
.scroll .line+.line{margin:0}
.ownership button.row:hover,.selected{background:#eff6ff}
small{white-space:nowrap}
dialog{border:1px solid #cbd5e1;border-radius:12px;padding:22px;width:min(450px,92vw);color:#1e293b}
dialog::backdrop{background:#0f172a55}
form{display:grid;gap:12px}
form label{display:flex;justify-content:space-between;align-items:center}
form h3{margin:0}
.ownership form>select,.ownership form>input:not([type=checkbox]){width:100%;max-width:none}
form .line{justify-content:flex-end}
summary{cursor:pointer;color:#1565c0}
@media(max-width:1100px){.layout{grid-template-columns:1fr}}
</style>
