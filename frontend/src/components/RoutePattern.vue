<template>
 <div class="pattern">
  <div class="controls">
   <select v-model="car" aria-label="经验车辆"><option v-for="c in cars" :key="c">{{c}}</option></select>
   <select v-model="detail" aria-label="经验粒度"><option :value="false">岗位点</option><option :value="true">实际停车位置</option></select>
   <select v-model="trip" aria-label="经验趟次"><option :value="0">全天</option><option v-for="t in trips" :key="t" :value="t">第 {{t}} 趟</option></select>
   <label>主干覆盖 <select v-model="support"><option v-for="n in [70,80,90,100]" :value="n" :key="n">{{n}}%</option></select></label>
   <label>分支至少 <select v-model="minimum"><option v-for="n in [1,2,3,5]" :key="n" :value="n">{{n}} 天</option></select></label>
   <label v-if="!linear"><input type="checkbox" v-model="showFacilities"/> 显示辅助作业点</label>
   <label><input type="checkbox" v-model="linear"/> 原平均顺序</label>
  </div>
  <template v-if="linear"><p>原平均顺序按车辆全天的岗位访问计算，不区分趟次和停车位置。</p><slot :car="car"/></template>
  <template v-else>
   <p>{{tree.days.length}} 个有收运记录的作业日，{{tree.variantCount}} 种收运顺序。{{tree.trunk.length}} 个主干节点，{{tree.matched.size}} 天完整匹配，{{tree.exceptions.length}} 天有调整，全部纳入同一棵树。{{trip?'分趟统计排除未识别卸料的日期。':''}}主干和顺序种数只统计收运点。</p>
   <div v-if="showFacilities" class="legend">
    <span class="collect">收运点</span>
    <span v-for="(label,type) in facilityLabels" :key="type" :class="type">{{label}}</span>
    <small>辅助作业点按实际到访顺序显示，点击日期查看当天记录。</small>
   </div>
   <div class="dates">
    <button :class="{active:!day}" @click="day=''">全部日期</button>
    <button v-for="d in days" :key="d" :title="d+' '+(tree.exceptions.includes(d)?'顺序调整或缺站':'')" :disabled="!tree.routes.has(d)" :class="{active:d===day,exception:tree.exceptions.includes(d)}" @click="toggle(d)">{{d.slice(5)}}</button>
   </div>
   <div v-if="day" class="actual">
    <b>{{day}} · {{tree.matched.has(day)?'实际顺序':'顺序调整或缺站'}}</b>
    <button @click="emit('openDay',day,car,detail)">查看当天地图</button>
    <div class="sequence"><template v-for="(id,i) in tree.routes.get(day)" :key="id">
     <span v-if="i">→</span><b :class="kind(id)">{{name(id)}}</b>
    </template></div>
   </div>
   <p v-else>点日期高亮当天路线，橙色日期表示主干有缺站或顺序变化。↕ 表示同一站可出现在不同位置，悬停可对照，点击查看该分支日期。</p>
   <div v-if="picked" class="inspect">
    <b>{{picked.title}} · {{picked.days.length}} 天</b>
    <button v-if="picked.id" @click="emit('edit',tree.nodes.get(picked.id))">点位设置</button>
    <button @click="picked=null">收起</button>
    <div class="dates"><button v-for="d in picked.days" :key="d" :class="{active:d===day}" @click="toggle(d)">{{d.slice(5)}}</button></div>
    <div v-if="picked.note">{{picked.note}}</div>
   </div>
   <p v-if="!tree.days.length">没有可用的历史记录。</p>
   <p v-else-if="!tree.trunk.length">未找到稳定主干，按实际完整顺序分组。</p>
   <div class="chart" ref="chart" v-if="tree.days.length" :class="{tracking:day}">
    <template v-for="(s,i) in segments" :key="i">
     <i v-if="i && s.anchor && segments[i-1].anchor" class="arrow"></i>
     <button v-if="s.anchor" class="node anchor" :class="[kind(s.anchor),{lit:day}]" @click="inspect(s.anchor)">
      <b>{{numbered(s.anchor,day)}}</b><small>{{caption(s.anchor)}}</small>
     </button>
     <div v-else class="fork">
      <div class="branches" :style="{'--lanes':s.visible.length}">
       <svg v-if="s.visible.length" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
        <path v-for="(v,j) in s.visible" :key="j" :class="{chosen:day && v.days.includes(day)}" :d="curve(j,s.visible.length)"/>
       </svg>
       <div class="lanes">
        <div v-for="(v,j) in s.visible" :key="j" class="lane" :class="{muted:day && !v.days.includes(day),taken:day && v.days.includes(day)}">
         <button class="count" :class="{lit:day && v.days.includes(day)}" @click="inspectBranch(v,s.slot)">{{branchLabel(v,s.slot)}} {{v.days.length}} 天</button>
         <template v-for="(id,n) in v.ids" :key="id">
          <i v-if="n" class="arrow"></i>
          <button class="node" :class="[kind(id),{lit:day && v.days.includes(day),linked:hovered===id}]"
            @mouseenter="hovered=id" @mouseleave="hovered=null" @focus="hovered=id" @blur="hovered=null" @click="inspect(id,v.days)">
           <b>{{numbered(id,v.days.includes(day))}}</b><small>{{caption(id,v.days)}}</small>
          </button>
         </template>
        </div>
       </div>
       <svg v-if="s.visible.length" class="join" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true">
        <path v-for="(v,j) in s.visible" :key="j" :class="{chosen:day && v.days.includes(day)}" :d="curve(j,s.visible.length)"/>
       </svg>
      </div>
      <button v-if="s.hidden" @click="expand(i)">展开另 {{s.hidden}} 种顺序</button>
      <button v-else-if="expanded.includes(i)" @click="expand(i)">收起分支</button>
     </div>
    </template>
   </div>
  </template>
 </div>
</template>
<script setup>
import {computed,ref,watch} from 'vue'
import {routePattern,calendarNote,facilityLabels} from '../routePatterns.js'
const props=defineProps({stats:Object,cars:Array,days:Array})
const emit=defineEmits(['openDay','edit'])
const car=ref(props.cars[0]),trip=ref(0),detail=ref(false),support=ref(80),minimum=ref(1)
const hovered=ref(null),chart=ref(null)
const showFacilities=ref(true)
const linear=ref(false),day=ref(''),picked=ref(null),expanded=ref([])
const trips=computed(()=>[...new Set(props.stats.visits.filter(v=>v.car===car.value && v.tripKnown && props.days.includes(v.day)).map(v=>v.trip))].sort((a,b)=>a-b))
const tree=computed(()=>routePattern(detail.value?props.stats.steps:props.stats.visits,props.days,
 {showFacilities:showFacilities.value,car:car.value,trip:trip.value,detail:detail.value,minSupport:support.value/100}))
watch(car,()=>{trip.value=0})
watch(tree,t=>{
 hovered.value=null;picked.value=null;expanded.value=[]
 if(!t.routes.has(day.value))day.value=''
},{flush:'sync'})
const segments=computed(()=>tree.value.segments.map((s,i)=>{
 if(s.anchor)return s
 const visible=s.variants.filter((v,j)=>s.slot || expanded.value.includes(i) || j===0 || v.days.includes(day.value) ||
   (j<5 && v.days.length>=minimum.value))
 return {slot:s.slot,visible,hidden:s.variants.length-visible.length}
}))
const order=computed(()=>new Map(tree.value.routes.get(day.value)?.map((id,i)=>[id,i+1])))
watch([day,segments],()=>{
 for(const lane of chart.value?.querySelectorAll('.taken') || []){
   const wrap=lane.closest('.branches')
   const box=lane.getBoundingClientRect(),view=wrap.getBoundingClientRect()
   if(box.left<view.left || box.right>view.right)wrap.scrollLeft+=box.left-view.left+(box.width-view.width)/2
 }
},{flush:'post'})
function toggle(d){day.value=day.value===d?'':d}
function expand(i){expanded.value=expanded.value.includes(i)?expanded.value.filter(n=>n!==i):[...expanded.value,i]}
const curve=(j,n)=>'M50 0 C50 14 '+(j+.5)*100/n+' 10 '+(j+.5)*100/n+' 24'
const kind=id=>tree.value.nodes.get(id).type
function name(id){
 const node=tree.value.nodes.get(id)
 return node.name+(node.nth>1?' · 第'+node.nth+'次':'')
}
function numbered(id,active){
 const prefix=active && day.value?order.value.get(id)+'　':''
 return prefix+name(id)+(tree.value.nodes.get(id).positions>1?' ↕':'')
}
function caption(id,dates){
 const {days,calendar}=tree.value.nodes.get(id)
 if(dates && dates.length!==days.length)return '此分支 '+dates.length+' 天 · 共 '+days.length+' 天'
 return '共 '+days.length+' 天'+(calendar?' · '+calendar.label:'')
}
function inspect(id,dates){
 const node=tree.value.nodes.get(id)
 const partial=dates && dates.length!==node.days.length
 picked.value={id,title:name(id)+(partial?' · 此分支':''),days:dates || node.days,
   note:(partial?'该站全部 '+node.days.length+' 天的规律 · ':'')+calendarNote(node.calendar)}
}
const branchLabel=(v,slot)=>v.ids.length?'经此分支':slot?'跳过此处':'无中间记录'
function inspectBranch(v,slot){
 picked.value={title:v.ids.map(name).join(' → ')||(slot?'跳过此处的'+name(slot):'无中间记录'),days:v.days}
}
</script>
<style scoped>
.pattern{margin-top:12px;min-width:0}
.controls,.dates{display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.pattern button,.pattern select{font-size:12px;border:1px solid #cbdbea;background:white;color:#19436b;border-radius:6px;padding:6px 9px;cursor:pointer}
.pattern button:hover{background:#eef6ff}
.dates button{padding:5px 8px}
.dates .exception{border-color:#d97706;color:#a65303}
.dates button:disabled{opacity:.42;cursor:default}
.pattern button.active,.pattern button.lit{background:#1360bc;color:white;border-color:#1360bc}
.inspect,.actual{padding:10px 14px;background:#eff6ff;line-height:1.9;margin-top:10px;border-radius:8px}
.inspect{background:#f1f7f6}.inspect button,.actual button{margin:0 4px}
.chart,.lane,.fork{display:flex;align-items:center;flex-direction:column}
.chart{margin:12px auto;max-height:65vh;overflow:auto;background:#f8fafc;border:1px solid #dce7f3;border-radius:10px;padding:18px 8px}
.chart>*{flex-shrink:0}
.pattern .node{min-width:176px;max-width:250px;white-space:normal;overflow-wrap:anywhere;padding:8px 14px}
.node small{display:block;margin-top:3px}
.pattern .anchor{background:#e5effe;border-color:#8fb8ef}
.pattern .count{color:#086959;border-color:#a6d9ce;margin-bottom:4px}
.fork{width:100%}.branches{max-width:100%;overflow:auto;width:calc(var(--lanes)*280px)}
.branches svg,.lanes{display:block;width:100%;min-width:calc(var(--lanes)*202px)}
.branches svg{height:24px}.join{transform:scaleY(-1)}
path{stroke:#90acc7;stroke-width:1.6;fill:none;vector-effect:non-scaling-stroke}
path.chosen{stroke:#1360bc;stroke-width:3}
.lanes{display:grid;grid-template-columns:repeat(var(--lanes),1fr)}
.lane{justify-content:center;background:linear-gradient(#b3c7dc,#b3c7dc) center/1px 100% no-repeat}
.muted{opacity:.42}
.taken{background:linear-gradient(#1360bc,#1360bc) center/3px 100% no-repeat}
.tracking>.arrow,.taken .arrow{background:#1360bc}
.tracking>.arrow:after,.taken .arrow:after{border-top-color:#1360bc}
.pattern .node.linked{outline:3px solid #e79712;outline-offset:1px}
.lane:has(.linked){opacity:1}
.lanes{padding:5px 0}
.arrow{height:18px;width:2px;background:#90acc7;position:relative;display:block}
.arrow:after{content:"";position:absolute;bottom:0;left:-3px;border:4px solid transparent;border-top-color:#90acc7;border-bottom:0}
.legend,.sequence{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin:6px 0}
.legend span,.sequence b{padding:2px 7px;border-radius:5px;font-size:12px}
.collect{--ink:#154d96;--tint:#e5effe}
.disposal{--ink:#a33b0a;--tint:#ffedd5}
.station{--ink:#993263;--tint:#fce7f3}
.fuel{--ink:#7034ac;--tint:#f3e8ff}
.wash{--ink:#006b60;--tint:#ccfbf1}
.base{--ink:#465569;--tint:#e2e8f0}
.legend span,.sequence b,.pattern button.node:not(.collect){color:var(--ink);background:var(--tint);border:1px solid var(--ink)}
.pattern button.node.lit:not(.collect){background:var(--ink);color:white}
.pattern button.node:hover{box-shadow:0 0 0 2px var(--ink)}
</style>
