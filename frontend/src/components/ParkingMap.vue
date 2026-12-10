<template>
  <section class="parking-map">
    <div class="parking-map-head"><strong>停车热点地图</strong><span>{{ status }}</span><button class="secondary" :disabled="!selected" @click="focus">定位选中热点</button><button class="secondary" @click="fit">显示全部</button></div>
    <div v-show="ready" ref="el" class="parking-map-canvas"></div>
    <div v-if="!ready" class="parking-map-fallback">
      <svg v-if="all.length" viewBox="0 0 900 520" aria-label="停车热点坐标预览">
        <circle v-for="(p,i) in plan" :key="'plan'+i" :cx="x(p.longitude)" :cy="y(p.latitude)" r="4" fill="#16a34a" />
        <circle v-for="(e,i) in raw" :key="'raw'+i" :cx="x(e.longitude)" :cy="y(e.latitude)" r="2.5" fill="#94a3b8" />
        <g v-for="g in groups" :key="g.id" class="parking-map-point" @click="$emit('select',g.id)">
          <circle :cx="x(g.longitude)" :cy="y(g.latitude)" :r="selected===g.id?12:8" :fill="selected===g.id?'#ea580c':'#2563eb'" stroke="white" stroke-width="2" />
          <text :x="x(g.longitude)+12" :y="y(g.latitude)-8" font-size="13">{{ g.id }} · {{ g.dayCount }}天</text>
        </g>
      </svg><p v-else>开始分析后，停车热点将在这里显示</p>
    </div>
    <small>蓝色：热点中心　橙色：选中热点　灰色：原始停车　绿色：岗位规划点。坐标 BD09。</small>
  </section>
</template>
<script setup>
import { computed, nextTick, onMounted, onBeforeUnmount, ref, watch } from 'vue'
const props=defineProps({ groups:{type:Array,default:()=>[]}, selected:String, raw:{type:Array,default:()=>[]}, plan:{type:Array,default:()=>[]}, radius:{type:Number,default:50} })
const emit=defineEmits(['select'])
const el=ref(null), ready=ref(false), status=ref('正在准备地图')
const BAIDU_MAP_AK=import.meta.env.VITE_BAIDU_MAP_AK || '', BAIDU_SCRIPT_TIMEOUT_MS=8000
let baiduMapLoader=null, map=null, disposed=false, generation=0
const all=computed(()=>[...props.groups,...props.plan,...props.raw].filter(p=>Number.isFinite(Number(p.longitude))&&Number.isFinite(Number(p.latitude))))
const bounds=computed(()=>{const ps=all.value; return {a:Math.min(...ps.map(p=>+p.longitude)),b:Math.max(...ps.map(p=>+p.longitude)),c:Math.min(...ps.map(p=>+p.latitude)),d:Math.max(...ps.map(p=>+p.latitude))}})
function x(v){ return 35+(v-bounds.value.a)/Math.max(.001,bounds.value.b-bounds.value.a)*830 }
function y(v){ return 480-(v-bounds.value.c)/Math.max(.001,bounds.value.d-bounds.value.c)*440 }
function focus(){const g=props.groups.find(g=>g.id===props.selected);if(map&&g)map.centerAndZoom(new window.BMap.Point(g.longitude,g.latitude),18)}
function fit(){ if(map && all.value.length) map.setViewport(all.value.map(p=>new window.BMap.Point(p.longitude,p.latitude)),{margins:[50,50,50,50]}) }
async function draw(){
 const run=++generation
 if(!BAIDU_MAP_AK){status.value='未配置地图密钥，显示坐标预览';return}
 try{
  ready.value=true; await nextTick(); const B=await loadBaiduMap(); if(disposed||run!==generation)return
  if(!map){map=new B.Map(el.value);map.centerAndZoom(new B.Point(118.04,36.85),13);map.enableScrollWheelZoom();map.addControl(new B.NavigationControl());map.addControl(new B.ScaleControl())}
  map.clearOverlays()
  for(const p of props.plan){const m=new B.Circle(new B.Point(p.longitude,p.latitude),12,{strokeColor:'#16a34a',fillColor:'#16a34a',fillOpacity:.7,strokeWeight:1});map.addOverlay(m)}
  for(const p of props.raw){const m=new B.Circle(new B.Point(p.longitude,p.latitude),5,{strokeColor:'#64748b',fillColor:'#94a3b8',fillOpacity:.7,strokeWeight:1});map.addOverlay(m)}
  for(const g of props.groups){
   const pos=new B.Point(g.longitude,g.latitude), active=props.selected===g.id, color=active?'#ea580c':'#2563eb'
   if(active)map.addOverlay(new B.Circle(pos,props.radius,{strokeColor:color,fillColor:color,fillOpacity:.08,strokeWeight:1}))
   const svg='<svg xmlns="http://www.w3.org/2000/svg" width="26" height="26"><circle cx="13" cy="13" r="'+(active?11:8)+'" fill="'+color+'" stroke="white" stroke-width="2"/></svg>'
   const icon=new B.Icon('data:image/svg+xml;charset=utf-8,'+encodeURIComponent(svg),new B.Size(26,26))
   const marker=new B.Marker(pos,{icon});marker.setTitle(g.id+' · '+g.dayCount+'天 / '+g.count+'次');marker.addEventListener('click',()=>emit('select',g.id));map.addOverlay(marker)
   const label=new B.Label(g.id+' · '+g.dayCount+'天',{position:pos,offset:new B.Size(12,-20)});label.setStyle({color,backgroundColor:'white',border:'1px solid '+color,borderRadius:'4px',padding:'3px 5px'});label.addEventListener('click',()=>emit('select',g.id));map.addOverlay(label)
  }
  status.value='点击热点查看停车明细';
 }catch(e){ if(!disposed){ready.value=false;status.value='底图加载失败，显示坐标预览'} }
}
watch(()=>[props.groups,props.plan],async()=>{await draw();fit()})
watch(()=>[props.raw,props.selected,props.radius],draw)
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
.parking-map{background:white;border:1px solid #d6e1ed;border-radius:10px;padding:14px;min-width:0}.parking-map-head{display:flex;flex-wrap:wrap;align-items:center;gap:12px;margin-bottom:12px}.parking-map-head button{padding:6px 10px;border-radius:6px;font-size:12px}.parking-map-head span{flex:1;font-size:12px;color:#64748b}.parking-map-canvas,.parking-map-fallback{height:520px;background:#f1f5f9;border-radius:6px}.parking-map-fallback{display:grid;place-items:center}.parking-map-fallback svg{width:100%;height:100%}.parking-map-point{cursor:pointer}.parking-map small{display:block;color:#64748b;margin-top:12px}
</style>
