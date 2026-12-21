<template>
  <section class="parking-map">
    <div class="parking-map-head"><strong>{{sequence?"访问顺序地图":ownership?"岗位归属地图":"停车热点地图"}}</strong><span>{{ status }}</span><button v-if="activeEvent" class="secondary" @click="focusEvent">定位本次停车</button><button class="secondary" :disabled="!selected" @click="focus">{{sequence?'定位访问':'定位选中热点'}}</button><button v-if="selected || activeEvent || parentKey" class="secondary" @click="emit('clear-selection')">取消选中</button><button class="secondary" @click="fit">显示全部</button></div>
    <div v-show="ready" ref="el" class="parking-map-canvas"></div>
    <div v-if="!ready" class="parking-map-fallback">
      <svg v-if="all.length" viewBox="0 0 900 520" aria-label="停车热点坐标预览">
        <polyline v-if="track.length" :points="track.map(t=>x(t.longitude)+','+y(t.latitude)).join(' ')" stroke="#2563eb" stroke-width="2" fill="none" />
        <line v-for="(l,i) in links" :key="'link'+i" :x1="x(l.p.longitude)" :y1="y(l.p.latitude)" :x2="x(l.g.longitude)" :y2="y(l.g.latitude)" stroke="#059669" stroke-dasharray="6 3" />
        <circle v-for="(p,i) in plan" @click="emit('parent',p.key)" :key="'plan'+i" :cx="x(p.longitude)" :cy="y(p.latitude)" :r="p.key && parentKey===p.key?10:6" fill="#16a34a" class="parking-map-point"><title>{{p.name}}</title></circle>
        <circle v-for="(e,i) in raw" :key="'raw'+i" :cx="x(e.longitude)" :cy="y(e.latitude)" r="2.5" fill="#94a3b8" />
        <circle v-for="e in excluded" :key="e.eventId" :cx="x(e.longitude)" :cy="y(e.latitude)" r="4" fill="none" stroke="#94a3b8" />
        <g v-for="g in groups" :key="g.id" class="parking-map-point" @click="$emit('select',g.id)">
          <circle :cx="x(g.longitude)" :cy="y(g.latitude)" :r="selected===g.id?12:8" :fill="g.color || (selected===g.id?'#ea580c':'#2563eb')" stroke="white" stroke-width="2" />
          <text :x="x(g.longitude)+12" :y="y(g.latitude)-8" font-size="13">{{sequence?g.id:g.id+' · '+g.dayCount+'天'}}</text>
        </g>
        <g v-if="activeEvent" aria-label="选中的单次停车位置"><circle :cx="x(activeEvent.longitude)" :cy="y(activeEvent.latitude)" r="14" fill="none" stroke="#7c3aed" stroke-width="3" /><circle :cx="x(activeEvent.longitude)" :cy="y(activeEvent.latitude)" r="5" fill="#7c3aed" stroke="white" stroke-width="2" /><text :x="x(activeEvent.longitude)+18" :y="y(activeEvent.latitude)+22" font-size="13" fill="#6d28d9">{{activeLabel}}</text></g>
      </svg><p v-else>开始分析后，停车热点将在这里显示</p>
    </div>
    <div v-if="activeEvent" class="parking-map-event" role="status">本次停车：{{activeLabel}} · {{Number(activeEvent.longitude).toFixed(6)}}, {{Number(activeEvent.latitude).toFixed(6)}}</div>
    <small v-if="sequence">数字为访问顺序，绿色虚线按访问顺序直连。蓝线为按需加载的车辆 GPS 轨迹。</small>
    <small v-else-if="ownership">绿色为岗位点，虚线连接选中点的归属关系。灰色散点为原始停车。坐标 BD09。</small>
    <small v-else>紫色：选中单次停车　蓝色：热点中心　橙色：选中热点　灰色：原始停车　绿色：岗位规划点。<span v-if="excluded.length"> 浅灰空心：未计入停车。</span>坐标 BD09。</small>
  </section>
</template>
<script setup>
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue'
const props=defineProps({ sequence:Boolean,track:{type:Array,default:()=>[]},ownership:Boolean,parentKey:String,links:{type:Array,default:()=>[]},activeEvent:{type:Object,default:null}, excluded:{type:Array,default:()=>[]}, groups:{type:Array,default:()=>[]}, selected:String, raw:{type:Array,default:()=>[]}, plan:{type:Array,default:()=>[]}, radius:{type:Number,default:50} })
const emit=defineEmits(['select','clear-selection','parent'])
const el=ref(null), ready=ref(false), status=ref('正在准备地图')
const BAIDU_MAP_AK=import.meta.env.VITE_BAIDU_MAP_AK || '', BAIDU_SCRIPT_TIMEOUT_MS=8000
let baiduMapLoader=null, map=null, disposed=false, generation=0
const all=computed(()=>[...props.groups,...props.track,...props.plan,...props.raw,...props.excluded,...(props.activeEvent?[props.activeEvent]:[])].filter(p=>Number.isFinite(Number(p.longitude))&&Number.isFinite(Number(p.latitude))))
const bounds=computed(()=>{const ps=all.value; return {a:Math.min(...ps.map(p=>+p.longitude)),b:Math.max(...ps.map(p=>+p.longitude)),c:Math.min(...ps.map(p=>+p.latitude)),d:Math.max(...ps.map(p=>+p.latitude))}})
function x(v){ return 35+(v-bounds.value.a)/Math.max(.001,bounds.value.b-bounds.value.a)*830 }
function y(v){ return 480-(v-bounds.value.c)/Math.max(.001,bounds.value.d-bounds.value.c)*440 }
const eventClock=value=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date(value))
const activeLabel=computed(()=>{const e=props.activeEvent;return e ? e.day+' · '+e.carCode+' · '+eventClock(e.originalStartTime || e.startTime)+'—'+eventClock(e.originalEndTime || e.endTime) : ''})
function focusEvent(){const e=props.activeEvent;if(map&&e)map.centerAndZoom(new window.BMap.Point(e.longitude,e.latitude),18)}
defineExpose({focusEvent,focusHotspot,focusParent})
function focusParent(key){
 const p=props.plan.find(p=>p.key===key)
 if(map && p) map.centerAndZoom(new window.BMap.Point(p.longitude,p.latitude),17)
}
function focusHotspot(id){
 const group=props.groups.find(g=>g.id===id)
 if(map && group)map.centerAndZoom(new window.BMap.Point(group.longitude,group.latitude),18)
}
function focus(){focusHotspot(props.selected)}
function fit(){ if(map && all.value.length) map.setViewport(all.value.map(p=>new window.BMap.Point(p.longitude,p.latitude)),{margins:[50,50,50,50]}) }
async function draw(){
 const run=++generation
 if(!BAIDU_MAP_AK){status.value='未配置地图密钥，显示坐标预览';return}
 try{
  ready.value=true; await nextTick(); const B=await loadBaiduMap(); if(disposed||run!==generation)return
  if(!map){map=new B.Map(el.value);map.centerAndZoom(new B.Point(118.04,36.85),13);map.enableScrollWheelZoom();map.addControl(new B.NavigationControl());map.addControl(new B.ScaleControl())}
  map.clearOverlays()
  const point=p=>new B.Point(p.longitude,p.latitude)
  if(props.track.length>1)map.addOverlay(new B.Polyline(props.track.map(point),{strokeColor:'#2563eb',strokeWeight:3,strokeOpacity:.7}))
  for(const {p,g} of props.links) map.addOverlay(new B.Polyline([point(p),point(g)],{strokeColor:'#059669',strokeStyle:'dashed',strokeWeight:3}))
  for(const p of props.plan){
   const active=p.key && props.parentKey===p.key
   const m=new B.Circle(point(p),12,{strokeColor:'#16a34a',fillColor:'#16a34a',fillOpacity:.7,strokeWeight:active?4:1})
   map.addOverlay(m)
   if(props.ownership){
    const svg='<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect x="2" y="2" width="16" height="16" rx="3" fill="#16a34a" stroke="white" stroke-width="2"/></svg>'
    const marker=new B.Marker(point(p),{icon:new B.Icon('data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg),new B.Size(20,20)),offset:new B.Size(-12,10)})
    marker.setTitle(p.name);marker.setZIndex(active?2800:1000)
    for(const item of [marker,m]) item.addEventListener('click',()=>emit('parent',p.key))
    map.addOverlay(marker)
   }
  }
  for(const p of props.raw){const m=new B.Circle(new B.Point(p.longitude,p.latitude),5,{strokeColor:'#64748b',fillColor:'#94a3b8',fillOpacity:0.7,strokeOpacity:1,strokeWeight:1});map.addOverlay(m)}
  for(const e of props.excluded) {
   const iconSvg='<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14"><circle cx="7" cy="7" r="5" fill="none" stroke="#94a3b8" stroke-width="2"/></svg>'
   const icon=new B.Icon('data:image/svg+xml;charset=utf-8,'+encodeURIComponent(iconSvg),new B.Size(14,14))
   map.addOverlay(new B.Marker(new B.Point(e.longitude,e.latitude),{icon,enableClicking:false}))
  }
  for(const g of props.groups){
   const pos=new B.Point(g.longitude,g.latitude), active=props.selected===g.id, color=g.color || (active?'#ea580c':'#2563eb')
   if(active && !props.sequence)map.addOverlay(new B.Circle(pos,props.radius,{strokeColor:color,fillColor:color,fillOpacity:.08,strokeWeight:1}))
   const svg='<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26"><circle cx="13" cy="13" r="'+(active?11:8)+'" fill="'+color+'" stroke="white" stroke-width="2"/></svg>'
   const icon=new B.Icon('data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg),new B.Size(26,26))
   const marker=new B.Marker(pos,{icon});marker.setTitle(props.sequence?g.title:g.id+' · '+g.dayCount+'天 / '+g.count+'次');marker.addEventListener('click',()=>emit('select',g.id));map.addOverlay(marker)
   if(props.ownership && !active && !props.links.some(l=>l.g.id===g.id))continue
   const label=new B.Label(props.sequence?g.id:g.id+' · '+g.dayCount+'天',{position:pos,offset:new B.Size(12,-20)});label.setStyle({color,backgroundColor:'white',border:'1px solid '+color,borderRadius:'4px',padding:'3px 5px'});label.addEventListener('click',()=>emit('select',g.id));map.addOverlay(label)
  }
  if(props.sequence && props.selected){
   const current=props.groups.find(g=>g.id===props.selected)
   if(current && !map.getBounds()?.containsPoint(point(current))) map.panTo(point(current))
  }
  if(props.activeEvent){
   const e=props.activeEvent, pos=new B.Point(e.longitude,e.latitude)
   const svg='<svg xmlns="http://www.w3.org/2000/svg" width="38" height="38"><circle cx="19" cy="19" r="16" fill="white" fill-opacity="0.65" stroke="#7c3aed" stroke-width="3"/><circle cx="19" cy="19" r="7" fill="#7c3aed" stroke="white" stroke-width="2"/></svg>'
   const marker=new B.Marker(pos,{icon:new B.Icon('data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg),new B.Size(38,38))})
   marker.setTitle('本次停车：'+activeLabel.value);marker.setZIndex(3000);map.addOverlay(marker)
   const label=new B.Label(activeLabel.value,{position:pos,offset:new B.Size(20,12)})
   label.setStyle({color:'#6d28d9',backgroundColor:'white',border:'2px solid #7c3aed',borderRadius:'5px',padding:'5px 8px',fontSize:'12px'});label.setZIndex(3001);map.addOverlay(label)
   if(!map.getBounds().containsPoint(pos))map.panTo(pos)
  }
  status.value=props.sequence?'点击编号查看访问明细':props.ownership?'点击绿色方块查看下属位置，点击圆点调整归属':props.activeEvent?'紫色标记为选中停车；橙色为聚合中心':'点击热点查看停车明细';
 }catch(e){ if(!disposed){ready.value=false;status.value='底图加载失败，显示坐标预览'} }
}
watch(()=>[props.groups,props.plan,props.raw,props.selected,props.radius,props.activeEvent,props.excluded,props.links,props.parentKey,props.track],draw)
onMounted(async()=>{await draw();fit()});onBeforeUnmount(()=>{disposed=true;generation++;map?.clearOverlays()})
function loadBaiduMap() {
  if (window.BMap) return Promise.resolve(window.BMap)
  if (baiduMapLoader) return baiduMapLoader
  baiduMapLoader = new Promise((resolve, reject) => {
    const callback = `initClusterBaiduMap_${Date.now()}`
    const script = document.createElement('script')
    let settled = false
    const fail = (message) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      delete window[callback]
      baiduMapLoader = null
      script.remove()
      reject(new Error(message))
    }
    const timer = window.setTimeout(() => fail('脚本加载超时'), BAIDU_SCRIPT_TIMEOUT_MS)
    window[callback] = () => {
      if (settled) return
      if (!window.BMap) {
        fail('脚本加载后未发现 BMap')
        return
      }
      settled = true
      clearTimeout(timer)
      delete window[callback]
      resolve(window.BMap)
    }
    script.onerror = () => fail('脚本加载失败')
    script.src = `https://api.map.baidu.com/api?v=3.0&ak=${encodeURIComponent(BAIDU_MAP_AK)}&callback=${callback}`
    document.head.appendChild(script)
  })
  return baiduMapLoader
}

</script>
<style scoped>
.parking-map{background:white;border:1px solid #d6e1ed;border-radius:10px;padding:14px;min-width:0}.parking-map-head{display:flex;flex-wrap:wrap;align-items:center;gap:12px;margin-bottom:12px}.parking-map-head button{padding:6px 10px;border-radius:6px;font-size:12px}.parking-map-head span{flex:1;font-size:12px;color:#64748b}.parking-map-canvas,.parking-map-fallback{height:520px;background:#f1f5f9;border-radius:6px}.parking-map-fallback{display:grid;place-items:center}.parking-map-fallback svg{width:100%;height:100%}.parking-map-point{cursor:pointer}.parking-map-event{margin-top:10px;padding:8px 10px;border-radius:6px;background:#f5f3ff;color:#6d28d9;font-size:12px;line-height:1.7}.parking-map small{display:block;color:#64748b;margin-top:12px}
</style>
