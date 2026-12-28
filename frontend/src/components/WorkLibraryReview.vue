<template>
 <span>{{work.libraryId?'已关联点位库':'临时点位库'}} · {{work.points.length}} 个位置</span>
 <button v-if="work.libraryId" :disabled="busy" @click="emit('view')">查看点位库</button>
 <button class="primary" :disabled="busy" @click="preview">
  {{work.libraryId?'更新点位库'+(count?'（'+count+' 项）':''):'保存为作业点位库'}}
 </button>
 <span v-if="message" role="status">{{message}}</span>
 <dialog ref="dialog" @cancel="busy&&$event.preventDefault()">
  <h3>{{work.libraryId?'更新点位库':'保存为作业点位库'}}</h3>
  <p>{{work.targetName}} · {{work.params.carCodes.join('、')}}</p>
  <template v-if="work.libraryId">
   <p>仅更新勾选项，保留其他字段和原始记录。新增位置需单独勾选。</p>
   <p v-if="rows.some(r=>r.blocked)" class="warning">部分位置已被其他人修改，已锁定。请重新匹配后核对。</p>
   <div class="scroll" v-if="rows.length">
    <table>
     <thead><tr><th><input type="checkbox" aria-label="全选可更新项" :checked="available.length>0&&checked.length===available.length" @change="checked=$event.target.checked?available:[]"></th>
      <th>位置</th><th>属性</th><th>库内</th><th>本次方案</th></tr></thead>
     <tbody><tr v-for="(r,i) in rows" :key="i">
      <td><input type="checkbox" v-model="checked" :value="i" :disabled="r.blocked" :aria-label="r.name+r.label"></td>
      <td>{{r.name}}</td><td>{{r.label}}</td><td>{{r.blocked?'版本已变化':r.before}}</td><td>{{r.after}}</td>
     </tr></tbody>
    </table>
   </div>
   <p v-else>没有需要同步的属性或范围外的新位置。</p>
  </template>
  <template v-else>
   <p>将按本次整理的位置、用途、桶数、规划频次和作业约束建立共享库，不修改公司岗位。</p>
   <label>库名称 <input v-model.trim="name" maxlength="120"></label>
   <p v-if="separate" class="warning">该岗位已有点位库。若希望沿用已有库，请返回停车分析勾选匹配。继续将另建独立库。</p>
  </template>
  <p v-if="error" class="warning">{{error}}</p>
  <footer><button :disabled="busy" @click="dialog.close()">取消</button>
   <button class="primary" :disabled="busy||(work.libraryId?!checked.length:!name)" @click="commit">
    {{work.libraryId?'确认更新 '+checked.length+' 项':separate?'另存为独立库':'确认建库'}}
   </button>
  </footer>
 </dialog>
</template>
<script setup>
import {computed,ref} from 'vue'
import {acceptReview,differences,post,reviewBody,reviewRows,root} from '../workWorkspace.js'
const props=defineProps({work:Object,api:Function})
const emit=defineEmits(['view','saved'])
const dialog=ref(),busy=ref(false),error=ref(''),message=ref(''),rows=ref([]),checked=ref([])
const count=computed(()=>differences(props.work).length)
const available=computed(()=>rows.value.flatMap((x,i)=>x.blocked?[]:[i]))
const separate=ref(false),name=ref('')
let library,snapshot,source
async function preview(){
 error.value='';message.value='';busy.value=true
 try{
  source=props.work
  snapshot=JSON.parse(JSON.stringify(source))
  const w=snapshot
  if(w.libraryId){
   library=await props.api(root+'/'+w.libraryId)
   const candidates=w.points.some(p=>!p.libraryPointId)||w.records.some(r=>r.state==='skip')?
    await props.api(root+'/'+w.libraryId+'/append',post({work:w})):[]
   rows.value=reviewRows(w,library,candidates)
   checked.value=available.value.filter(i=>rows.value[i].field!=='add')
  }else{
   const libs=await props.api(root)
   const unit=w.targetUnitId||w.params.unitId,route=w.targetId||w.params.routeId
   separate.value=libs.some(l=>String(l.unit_id)===String(unit)&&String(l.route_id)===String(route))
   name.value=(w.name||w.targetName)+(separate.value?' · 副本':'')
  }
  if(props.work===source)dialog.value?.showModal()
 }catch(e){message.value=e.message}finally{busy.value=false}
}
async function commit(){
 busy.value=true;error.value=''
 try{
  const w=props.work
  if(source!==w||JSON.stringify(w)!==JSON.stringify(snapshot))throw Error('分析内容已变化，请关闭后重新预览')
  if(w.libraryId){
   const chosen=checked.value.map(i=>rows.value[i])
   const data=await props.api(root+'/'+w.libraryId+'/review',post(reviewBody(snapshot,library,chosen)))
   acceptReview(w,data,chosen,library.points.at(-1)?.seq||0)
   message.value='已更新 '+chosen.length+' 项'
  }else{
   const data=await props.api(root,post({work:{...snapshot,name:name.value},newOnly:true,separate:separate.value}))
   if(data.reused)throw Error('相同方案已建库，请返回停车分析选择该库进行匹配')
   acceptReview(w,data,w.points.map(p=>({field:'add',key:p.key})))
   message.value='已关联 '+data.name
  }
  dialog.value.close()
  emit('saved')
 }catch(e){error.value=e.message}finally{busy.value=false}
}
</script>
<style scoped>
button,select{font:inherit;background:white;border:1px solid #c5d7eb;border-radius:6px;padding:7px 10px;color:#1455a5;cursor:pointer}
button.primary{background:#145fc4;border-color:#145fc4;color:white}
button:disabled{opacity:.5;cursor:default}
table{width:100%;border-collapse:collapse}input:not([type=checkbox]){padding:7px;border:1px solid #c5d7eb;border-radius:5px}
dialog{width:min(860px,92vw);border:1px solid #cadaec;border-radius:12px;padding:20px;color:#193858}
dialog::backdrop{background:#10274060}footer{display:flex;gap:10px;justify-content:flex-end;margin-top:16px}
.scroll{max-height:55vh;overflow:auto}td,th{padding:8px;border-bottom:1px solid #dde5ec;text-align:left}th{position:sticky;top:0;background:#edf4fc}
.warning{color:#a24500}input:not([type=checkbox]){min-width:290px}
</style>
