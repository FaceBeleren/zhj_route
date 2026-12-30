<template>
 <WorkLibrary v-if="librarySource" :api="api" :initial="librarySource" @back="librarySource=null"/>
 <div v-show="!librarySource" class="work" ref="page">
  <section class="panel">
   <div class="bar">
    <button @click="back">‹ 返回停车结论</button>
    <h2>岗位作业分析</h2>
    <span class="stretch"></span>
    <select aria-label="选择作业版本" v-model="version">
     <option value="">从停车结论重新分析</option>
     <option v-for="v in versions" :value="v.id" :key="v.id">{{v.local?"本机 · ":""}}{{v.auto?"自动保存 · ":""}}{{v.name}} · {{new Date(v.time).toLocaleString()}}</option>
    </select>
    <button :disabled="busy" @click="open(version)">打开</button>
    <button v-if="work" @click="download">导出 JSON</button>
    <button  :disabled="busy || !work" @click="save()">保存作业方案</button>
    <WorkLibraryReview v-if="work" :key="work.sourceId" :work="work" :api="api" @view="librarySource={id:work.libraryId}" @saved="save()"/>
   </div>
   <p v-if="busy">正在处理…</p>
   <p v-if="error" role="alert">{{error}}</p>
   <template v-if="work">
    <p>{{work.targetName}}　{{work.params.carCodes.join('、')}}　{{work.params.startDate}} 至 {{work.params.endDate}} · {{total.days}} 个有效统计日</p>
    <div class="bar"><label>方案名称 <input v-model="work.name" maxlength="120" /></label>
     <span class="sub">{{dirty?'有未保存修改':message}}</span>
     <details><summary>高级设置</summary>
      <label>同点连续停车合并间隔（分钟） <input type="number" min="0" max="240" :value="work.mergeMinutes" @change="setGap" /></label>
      <p>按车辆和班次日合并，日明细中可指定分开或合并。频次按有效统计日计算，排除整日、查询失败、缺少流水及不完整夜班不进入分母。</p>
      <p>来源结论 {{work.sourceName}} · {{work.sourceId}}。自动保存进度，手动保存生成独立版本。</p>
     </details>
    </div>
   </template>
  </section>
  <template v-if="work">
   <div class="metrics">
    <article><span>收运点</span><b>{{total.points}} <small>个</small></b><small>另有 {{unknown}} 个点类型待确认</small></article>
    <article><span>日均推断收运访问</span><b>{{num(total.visits)}} <small>次</small></b><small>按作业位置归纳，同点可多次</small></article>
    <article><span>{{total.missing || unknown?'已估点日均量':'估算日均垃圾量'}}</span><b>{{num(total.daily)}} <small>L</small></b><small>历史 {{total.historical}} · 配置 {{total.configured}} · 人工 {{total.manual}} · 待补 {{total.missing}}</small></article>
    <article><span>日均访问耗时</span><b>{{num(total.minutes)}} <small>分钟</small></b><small>含场站等停靠的访问跨度</small></article>
   </div>
   <section class="panel">
    <p class="sub">调整只在本方案生效，自动保存不会写入点位库。{{work.libraryId?'需要长期沿用时，点击更新点位库核对差异。':'可直接分析和试排，需要跨周期复用时再保存为作业点位库。'}}</p>
    <nav class="bar"><button v-for="g in sections" :key="g.name" :class="{active:section===g}" @click="tab=tabs[g.items[0]]">{{g.name}}</button></nav>
    <div class="bar toolbar" v-if="section.items.length>1"><button v-for="i in section.items" :key="i" :class="{active:tab===tabs[i]}" @click="tab=tabs[i]">{{tabs[i]}}</button></div>
    <WorkDayCompare @repair="saveGpsRepair" v-if="tab===tabs[5]" :work="work" :stats="stats" :api="api" @open-day="openRouteDay" @save="work.dayComparison=$event"/>
    <WorkTripPlan @repair="saveGpsRepair" @open-day="openRouteDay" v-if="tab===tabs[6]" :work="work" :stats="stats" :api="api" @save-plan="work.tripPlan=$event"/>
    <template v-if="tab===tabs[0]">
     <div class="bar"><p class="stretch">点击点位查看平分明细。总桶容量由有效停车位置平分，标黑位置不参与。默认每处每日计一次，可按点位启用重复计量，按近满清空估算。</p>
      <input placeholder="搜索点位" v-model.trim="keyword" />
      <label><input type="checkbox" v-model="missingOnly" /> 仅待维护</label>
     </div>
     <div class="scroll">
      <table><thead><tr><th>点位</th><th>类型</th><th>桶配置（L × 数量）</th><th>总容积 L</th><th>历史访问</th><th>配置频次</th><th>到访频次</th><th>估量频次</th><th>日均量 L</th><th>典型到达</th><th>平均停车 / 跨度</th><th>典型序位</th><th>作业约束</th></tr></thead>
       <tbody><tr v-for="r in filtered" :key="r.key" @click="edit(r)" class="clickable">
        <td><button class="link">{{r.name}}</button> <small v-if="r.added">新增</small></td>
        <td><span :class="{warn:r.type==='unknown'}">{{types[r.type]}}</span></td>
        <td>{{r.bins.map(b=>b.liter+' × '+b.count).join('、') || (r.type==='collect'?'待维护':'—')}}</td>
        <td>{{num(r.volume)}}</td><td>{{r.active}} 天 / {{r.count}} 次</td>
        <template v-if="r.type==='collect'">
         <td :title="r.configured?.source==='HISTORICAL_SCHEDULE'?'历史排班周期':'岗位绑定'">{{freq(r.configured)}}</td><td :title="calendarNote(r.calendar)">{{r.calendar?.label || r.pattern}} <small v-if="deviations(r)">偏差 {{deviations(r)}} 天</small></td>
         <td>{{freq(r.adopted)}} <small>{{r.equivalent && r.origin==='历史'?r.locations.length+'处平分折算':r.origin}}</small></td><td class="value">{{num(r.daily)}}</td>
        </template><td v-else colspan="4" class="sub">不参与垃圾量估算</td>
        <td>{{arrival(r.arrival)}}</td><td>{{num(r.avgStop)}} / {{num(r.avgSpan)}} 分</td><td>{{ranks(r)}}</td><td :title="r.rules.note">{{ruleText(r.rules)||'—'}} <small class="warn" v-if="r.conflicts">{{r.conflicts}} 次不符</small></td>
       </tr></tbody>
      </table>
     </div>
    </template>
    <template v-if="tab===tabs[1]">
     <div class="bar toolbar">
      <select aria-label="还原粒度" v-model="detail" @change="selected=''"><option :value="false">岗位访问</option><option :value="true">实际停车位置</option></select>
      <button :disabled="dayIndex<=0" @click="dayIndex--">前一天</button>
      <select v-model="dayIndex" aria-label="作业日期"><option v-for="(d,i) in work.days" :key="d.day" :value="i">{{d.day}} {{d.status}}</option></select>
      <button :disabled="dayIndex>=work.days.length-1" @click="dayIndex++">后一天</button>
      <select aria-label="车辆" v-model="car"><option v-for="c in work.params.carCodes" :key="c">{{c}}</option></select>
      <button v-if="work.params.routeId" :disabled="gpsBusy" @click="toggleGps">{{gpsBusy?'正在读取':track.length?'隐藏 GPS':'加载 GPS 回放'}}</button>
      <span>{{sequence.length}} 次访问 · {{dailyVisits.length}} 次收运访问 · <template v-if="work.days[dayIndex]?.status">该日未纳入估算</template><template v-else>按实际到访位置估算 {{num(dailyEstimate)}} L{{dailyVisits.some(v=>v.estimate==null)?'（部分缺桶信息）':''}}</template></span>
     </div>
     <WorkGpsPlayer v-if="track.length&&!librarySource" ref="player" :track="track" :visits="sequence" @frame="moveVehicle" @visit="playingOrder=$event"/>
     <p v-if="gpsNotice">{{gpsNotice}}</p>
     <div class="split">
      <ParkingMap sequence ref="map" :groups="markers" :links="links" :selected="selected" :track="track" @select="select" @clear-selection="selected=''" />
      <div class="visits">
       <p>{{hasStation?'按中转站 / 处置场停靠推断分趟':'未识别卸料场站，按时间连续展示'}} · {{ignored}} 条未归属、待确认或非收运记录未列入</p>
       <template v-for="(v,i) in sequence" :key="v.events[0].eventId">
        <h4 v-if="hasStation && sequence[i-1]?.trip!==v.trip">第 {{v.trip}} 趟</h4>
        <button class="visit" :class="{playing:playingOrder===v.order,selected:selected===String(v.order)}" @click="select(String(v.order),true)">
         <b>{{v.order}}</b><span>{{v.name}}<small>{{types[v.type]}} <template v-if="v.tripKnown">· 第 {{v.trip}} 趟第 {{v.rank}} {{detail?'处':'站'}}</template> · {{v.events.length}} 次停车<template v-if="v.estimate!=null"> · {{num(v.estimate)}} L</template></small></span>
         <span>{{time(v.start)}}–{{time(v.end)}}<small>停车 {{num(v.stop)}} / 跨度 {{num(v.span)}} 分</small></span>
        </button>
        <div class="parts" v-if="selected===String(v.order)">
         <p v-if="v.issues?.length || v.notes?.length" class="warn">{{[...v.issues,...v.notes].join('、')}}</p>
         <div v-for="(e,j) in v.events" :key="e.eventId" class="bar">
          <span>{{e.location}} · {{time(e.start)}}–{{time(e.end)}} {{e.supplement?'补入':''}}</span>
          <select v-if="!detail && (j || adjacent(i,e))" :value="work.boundaries[e.eventId] || ''" aria-label="访问分合" @change="boundary(e,$event)">
           <option value="">自动判断</option><option value="split">从这里拆分</option><option value="join">与前次合并</option>
          </select>
         </div>
        </div>
       </template>
       <p v-if="!sequence.length">当天没有可展示的归属访问。</p>
      </div>
     </div>
    </template>
    <template v-if="tab===tabs[2]">
     <div class="bar toolbar">
      <select v-model="matrixDetail" aria-label="频次粒度"><option :value="false">频次对照</option><option :value="true">原始停车分组</option></select>
      <template v-if="planning">
       <input v-model.trim="frequencySearch" placeholder="查找收运位置">
       <label><input type="checkbox" v-model="unconfirmed"> 仅未确认</label>
       <label><input type="checkbox" v-model="conflictsOnly"> 仅看登记差异</label>
       <button :disabled="!matrixRows.length" @click="invertFrequency">反选</button>
       <button v-if="picked.length" @click="frequencyKeys=[]">清空选择</button>
       <button class="primary" :disabled="!picked.length" @click="frequencyBatch.open()">批量调整规划频次（{{picked.length}}）</button>
       <WorkFrequencyBatch ref="frequencyBatch" :rows="picked" :work="work" @done="finishBatch"/>
       <span role="status" v-if="batchNote">{{batchNote}}</span>
       <button v-if="!picked.length&&suggested.length" @click="confirmHistory">确认无冲突的历史建议（{{suggested.length}}）</button>
      </template>
      <p v-if="planning">到访频次按位置统计。公司登记沿用岗位配置，拆分位置仅作父点参考。勾选收运点可批量采用登记、历史或自定义频次，试排会采用未确认的建议。</p><p>点表头升序、再点降序、第三次恢复。频次按日均次数排序。数字为到访次数，橙框为偏离推断规律的日期，灰色为未纳入统计的日期。点击日期格查看当天顺序。重复到访是否计量由点位设置决定。</p>
     </div>
     <div v-if="planning" class="bar toolbar">
      <label>至少到访 <input type="number" min="1" step="1" v-model.number="ratioMin" aria-label="折算最低到访次数"> 次</label>
      <button class="primary" :disabled="!ratioList.length" @click="applyRatio">一键折算规划频次（{{ratioList.length}}）</button>
      <span class="sub">{{picked.length?'仅勾选项':'当前筛选范围'}} · 跳过已确认点 · {{work.days.filter(d=>!d.status).length}} 个有效日 ÷ 到访次数，四舍五入取整。超过每天一次时按日均次数取整，基准日取最后到访日。</span>
      <span v-if="!Number.isSafeInteger(ratioMin)||ratioMin<1" class="warn">请输入正整数</span>
      <button v-if="ratioUndo.length" @click="undoRatio">撤销上次折算</button>
     </div>
     <div class="scroll">
      <table class="matrix"><thead><tr>
       <th v-for="group in matrixHeaders" :key="group[0][0]" :aria-sort="group.some(([key])=>key===sortKey)?(sortDirection===1?'ascending':'descending'):undefined">
        <label v-if="planning&&group[0][0]==='name'"><input type="checkbox" aria-label="全选筛选结果" :disabled="!matrixRows.length" :checked="!!picked.length&&picked.length===matrixRows.length" :indeterminate="picked.length>0&&picked.length<matrixRows.length" @change="frequencyKeys=$event.target.checked?matrixRows.map(r=>r.key):[]">全选　</label>
        <template v-for="([key,title],i) in group" :key="key">
         <span v-if="i"> / </span>
         <button class="sortField" :class="{sorting:key===sortKey}" :title="title+' · 点击升序、降序、恢复默认'" @click="toggleSort(key)">{{title}}<span>{{sortIcon(key)}}</span></button>
        </template>
       </th>
       <th v-for="d in work.days" :key="d.day" :aria-sort="sortKey===d.day?(sortDirection===1?'ascending':'descending'):undefined">
        <button class="sortField" :class="{sorting:d.day===sortKey}" :disabled="!!d.status" :title="d.day+' '+(d.status||'按当天到访次数排序')" @click="toggleSort(d.day)">{{d.day.slice(5)}}<br/>{{week(d.day)}}<span>{{sortIcon(d.day)}}</span></button>
       </th>
      </tr></thead>
      <tbody><tr v-for="r in matrixRows" :key="JSON.stringify([r.key,r.location])">
       <td><input v-if="planning" type="checkbox" :aria-label="'选择 '+r.name" v-model="frequencyKeys" :value="r.key"> <button class="link" @click="r.location?editPosition(r):edit(r)">{{r.location?r.parentName+' · '+r.location+' '+r.name:r.name}}</button></td>
       <td v-if="planning" :title="r.configured?.source==='HISTORICAL_SCHEDULE'?'统计期岗位排班':r.configured?.source==='ROUTE_BINDING'?'岗位绑定频次':'方案内登记值'">{{freq(r.configured)}} <small v-if="r.configured&&r.sharedConfig">父点参考</small></td>
       <td :title="calendarNote(r.calendar)">{{r.calendar?.label || r.pattern}} <small v-if="deviations(r)" class="warn">偏差 {{deviations(r)}} 天</small></td>
       <td v-if="planning" :class="{warn:conflict(r)}">{{comparison(r)}}</td>
       <td v-if="planning"><WorkFrequencyCell :r="r"  :work="work"/></td>
       <td>{{r.active}} / {{r.count}}</td><td>{{num(r.meanGap)}} / {{num(r.medianGap)}} / {{num(r.longest)}}</td>
       <td v-for="(d,i) in work.days" :key="d.day"><button :title="d.day+' '+(d.status || deviation(r,d.day))" :class="[deviation(r,d.day)?'different':'',d.status?'na':r.counts[d.day]>1?'many':r.counts[d.day]?'one':'']" @click="openDay(i,r)">{{d.status?'—':r.counts[d.day]||'·'}}</button></td>
      </tr></tbody></table>
     </div>
    </template>
    <template v-if="tab===tabs[4]">
     <div class="bar toolbar">
      <input placeholder="搜索点位或位置编号" v-model.trim="positionSearch" />
      <span class="sub">共 {{positions.length}} 处 · 点击位置名称设置别名和约束，点击访问记录回看当天地图</span>
     </div>
     <p>按车辆、作业日和岗位访问统计，同一次访问内相同位置计一次。卸料后从下一个收运点开始新趟，未识别卸料的日期单列。趟内序号只数收运位置。</p>
     <div class="scroll">
      <table><thead><tr><th>停车位置</th><th>所属点位</th><th>天 / 次</th><th>到访频次</th><th>分趟与首末次数</th><th>典型到达</th><th>平均停车</th><th>自动日均 L</th><th>作业约束</th></tr></thead>
       <tbody><tr v-for="l in positions" :key="l.key+'|'+l.location" :class="{selected:focused?.location===l.location && focused.key===l.key}">
        <td><button class="link" @click="editPosition(l)">{{l.location}} {{l.name}}</button></td>
        <td><button class="link" @click="edit(rowMap.get(l.key))">{{l.parentName}}</button></td>
        <td><button class="link" @click="focusHistory(l)" title="查看访问记录">{{l.active}} 天 / {{l.count}} 次 ↗</button></td>
        <td>{{freq(l.history)}}<small v-if="l.count>l.active"> · 有回访</small></td>
        <td><div v-for="t in l.trips" :key="t.trip">第 {{t.trip}} 趟 {{t.count}} 次 · 首 {{t.first}} / 末 {{t.last}}</div>
         <small v-if="l.unknownTrips">趟次待核实 {{l.unknownTrips}} 次</small></td>
        <td>{{arrival(l.arrival)}}</td><td>{{num(l.avgStop)}} 分</td><td>{{num(l.daily)}}</td>
        <td :title="l.rules?.note">{{l.custom?'单独设置':'继承'}} · {{ruleText(l.rules)||'不限'}}
         <button class="link" v-if="l.conflicts" @click="focusHistory(l)">{{l.conflicts}} 次不符</button></td>
       </tr></tbody>
      </table>
      <p v-if="!positions.length">没有匹配的有效收运位置。</p>
     </div>
     <template v-if="focused">
      <div class="bar"><h3>{{focused.parentName}} · {{focused.location}} 访问记录</h3><button @click="focused=null">收起</button></div>
      <div class="scroll history"><table><thead><tr><th>作业日</th><th>车辆</th><th>分趟及顺序</th><th>停车起止</th><th>估算 L</th><th>历史对照</th></tr></thead>
       <tbody><tr v-for="v in history" :key="v.events[0].eventId">
        <td><button class="link" @click="showStep(v)">{{v.day}} ↗</button></td><td>{{v.car}}</td>
        <td>{{v.tripKnown?'第 '+v.trip+' 趟 · 第 '+v.rank+' / '+v.size+' 处':'趟次待核实'}}</td>
        <td>{{time(v.start)}}–{{time(v.end)}}</td><td>{{num(v.estimate)}}</td>
        <td :class="{warn:v.issues.length}">{{[...v.issues,...v.notes].join('、') || '—'}}</td>
       </tr></tbody></table></div>
     </template>
    </template>
    <template v-if="tab===tabs[3]">
     <RoutePattern :stats="stats" :cars="work.params.carCodes" :days="validDays" @open-day="openRouteDay" @edit="editRouteNode">
      <template #default="{car:c}">
      <h3>{{c}}</h3>
      <div class="bar route"><button v-for="(g,i) in steps(c)" :key="i" @click="edit(rowMap.get(g.key))">
       <b>{{i+1}}　{{g.name}}{{g.nth>1?' · 第'+g.nth+'次':''}}</b><small>{{arrival(g.arrival)}} · {{g.support}} 天</small>
      </button></div>
      <p v-if="!steps(c).length">无有效收运访问</p>
      </template>
     </RoutePattern>
    </template>
   </section>
   <dialog ref="positionDialog" @close="positionDraft=null">
    <form v-if="positionDraft" @submit.prevent="applyPosition">
     <h3>{{positionDraft.parentName}} · {{positionDraft.location}}</h3>
     <label>位置别名 <input v-model.trim="positionDraft.name" maxlength="60" placeholder="例如西六路北侧" /></label>
     <label><input type="checkbox" v-model="positionDraft.custom" /> 单独指定此位置的作业约束</label>
     <WorkRules v-if="positionDraft.custom" :r="positionDraft.rules" />
     <p v-else>继承岗位点 · {{ruleText(rowMap.get(positionDraft.key).rules)||'不限'}}</p>
     <div class="bar"><button type="button" @click="positionDialog.close()">取消</button><button class="primary">应用到当前方案</button></div>
    </form>
   </dialog>
   <dialog ref="editor" @close="draft=null">
    <form v-if="draft" @submit.prevent="apply">
     <h3>点位设置</h3><label>位置名称 <input required maxlength="120" v-model.trim="draft.name"></label>
     <label>业务类型 <select v-model="draft.type"><option v-for="(v,k) in types" :key="k" :value="k">{{v}}</option></select></label>
     <template v-if="draft.type==='collect'">
      <h4>垃圾桶配置 <small v-if="draft.registered">原登记 {{num(draft.registered)}} L</small></h4>
      <div v-for="(b,i) in draft.bins" class="bar" :key="i">
       <input type="number" aria-label="单桶升数" min="0" step="any" required v-model.number="b.liter" /> L ×
       <input type="number" aria-label="桶数量" min="1" required v-model.number="b.count" /> 个
       <button type="button" @click="draft.bins.splice(i,1)">移除</button>
      </div>
      <button type="button" @click="draft.bins.push(newBin())">＋ 添加桶规格</button>
      <template v-if="draft.locations.length">
       <h4>停车位置平分明细 · {{draft.locations.length}} 处</h4>
       <div class="scroll">
        <table>
         <thead><tr><th>位置</th><th>天 / 次</th><th>到访频次</th><th>分配 L</th><th>日均 L</th></tr></thead>
         <tbody><tr v-for="l in draft.locations" :key="l.location">
          <td>{{l.location}}</td><td>{{l.active}} / {{l.count}}</td><td>{{freq(l.history)}}</td>
          <td>{{num(draftShare)}}</td><td>{{num(draftShare ? draftShare*(draft.repeatVisits?l.count:l.active)/total.days : null)}}</td>
         </tr></tbody>
        </table>
       </div>
       <label><input type="checkbox" v-model="draft.repeatVisits" /> 同位置重复访问也计入垃圾量</label>
       <small>默认同一位置每天只计一次。确认每次回访均重新清运时再开启，跨车回访也计入。</small>
      </template>
      <WorkRules :r="draft.rules" />
      <p>登记要求 {{ruleText(draft.registeredRules)||'未配置'}} <button type="button" @click="draft.rules=clone(draft.registeredRules)">恢复登记值</button></p>
      <p>历史分趟 · {{draft.trips.map(t=>'第'+t.trip+'趟 '+t.count+'次，其中首个收运 '+t.first+'次').join('；') || '待核实'}}{{draft.unknownTrips?' · 未识别 '+draft.unknownTrips+' 次':''}}</p>
      <p>岗位到访 {{freq(draft.inferred)}} · 岗位配置 {{freq(draft.configured)}}</p>
      <div class="bar"><label>采用频次 <select v-model="choice">
       <option value="auto">自动（按位置平分）</option><option v-if="draft.configured" value="config">原配置</option><option value="manual">手动指定</option>
      </select></label></div>
      <div v-if="choice==='manual'" class="bar">
       <input aria-label="周期天数" type="number" min="1" required v-model.number="manual.period" /> 天
       <input aria-label="收运次数" type="number" min="0" required v-model.number="manual.count" /> 次
      </div>
      <p v-if="choice!=='auto'">指定频次只覆盖岗位日均量，每日还原仍按实际到访位置估算。</p>
      <p class="value">预计日均 {{num(preview)}} L</p>
     </template>
     <div class="bar"><button type="button" @click="editor.close()">取消</button><button class="primary">应用到当前方案</button></div>
    </form>
   </dialog>
  </template>
 </div>
</template>
<script setup>
import WorkDayCompare from './WorkDayCompare.vue'
import WorkTripPlan from './WorkTripPlan.vue'
import WorkFrequencyBatch from './WorkFrequencyBatch.vue'
import WorkFrequencyCell from './WorkFrequencyCell.vue'
import WorkLibraryReview from './WorkLibraryReview.vue'
import WorkGpsPlayer from './WorkGpsPlayer.vue'
import {workspace,settingsOf} from '../workWorkspace.js'
import {sortFrequencyRows} from '../workFrequencySort.js'
import {historical,comparison,canConfirm,ratioSchedules} from '../workSchedule.js'
import {computed,ref,watch,onMounted,nextTick,onBeforeUnmount} from 'vue'
import {readPlan,listWork,saveWork,readWork,newId} from '../parkingLibrary.js'
import {prepareWork,analyzeWork,types} from '../workAnalysis.js'
import {timelineTick} from '../parkingTimeline.js'
import {newBin,restoreRules,ruleText} from '../workRules.js'
import WorkLibrary from './WorkLibrary.vue'
import WorkRules from './WorkRules.vue'
import RoutePattern from './RoutePattern.vue'
import {calendarNote} from '../routePatterns.js'
import ParkingMap from './ParkingMap.vue'

const librarySource=ref(null)
const props=defineProps({sourceId:String,api:Function})
const emit=defineEmits(['back'])
const tabs=['点位作业统计','每日作业还原','到访频次','经验顺序','实际停车位置','路线优化对比','未来规划']
const tab=ref(tabs[0]),work=ref(null),page=ref(),busy=ref(false),error=ref(''),message=ref('')
const sections=[{name:'点位整理',items:[0,4]},{name:'作业规律',items:[2]},{name:'历史还原',items:[1,3]},{name:'路线优化',items:[5,6]}]
const section=computed(()=>sections.find(g=>g.items.includes(tabs.indexOf(tab.value))))
const version=ref(''),versions=ref([]),dirty=ref(false),keyword=ref(''),missingOnly=ref(false)
const dayIndex=ref(0),car=ref(''),selected=ref(''),map=ref()
const clone=data=>JSON.parse(JSON.stringify(data))
const stats=computed(()=>analyzeWork(work.value))
const total=computed(()=>stats.value.total)
const unknown=computed(()=>stats.value.rows.filter(r=>r.type==='unknown').length)
const rowMap=computed(()=>new Map(stats.value.rows.map(r=>[r.key,r])))
const filtered=computed(()=>stats.value.rows.filter(r=>r.name.includes(keyword.value) &&
  (!missingOnly.value || r.type==='unknown' || (r.type==='collect' && r.daily==null))))
const freq=f=>f?f.period+'天'+f.count+'次':'—'
const num=v=>v==null?'—':v.toLocaleString('zh-CN',{maximumFractionDigits:2})
const time=t=>new Date(t).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})
const arrival=v=>v==null?'—':timelineTick(Math.round(v))
const week=d=>'日一二三四五六'[new Date(d).getUTCDay()]
const validDays=computed(()=>work.value.days.filter(d=>!d.status).map(d=>d.day))
const deviations=r=>r.calendar?r.calendar.errors+r.calendar.changed.length:0
function deviation(r,day){
 const c=r.calendar
 return c?.extra.includes(day)?'额外到访':c?.missing.includes(day)?'未到访':c?.changed.includes(day)?'次数不同':''
}
function openRouteDay(d,c,positions){
 dayIndex.value=work.value.days.findIndex(row=>row.day===d)
 car.value=c;detail.value=positions;selected.value='';tab.value=tabs[1]
}
function editRouteNode(node){
 const position=node.location && allPositions.value.find(l=>l.key===node.key && l.location===node.location)
 if(position)editPosition(position)
 else edit(rowMap.value.get(node.key))
}
const steps=c=>stats.value.typical.filter(v=>v.car===c)
const ranks=r=>work.value.params.carCodes.map(c=>{
  const indices=steps(c).flatMap((v,i)=>v.key===r.key?[i+1]:[])
  return indices.length?(work.value.params.carCodes.length>1?c+' ':'')+indices.join('、'):''
}).filter(Boolean).join(' / ')||'—'
const day=computed(()=>work.value?.days[dayIndex.value]?.day)
const detail=ref(false),matrixDetail=ref(false)
const sequence=computed(()=>(detail.value?stats.value.steps:stats.value.visits).filter(v=>v.day===day.value && v.car===car.value))
const dailyVisits=computed(()=>sequence.value.filter(v=>v.type==='collect'))
const dailyEstimate=computed(()=>{
  const amounts=dailyVisits.value.map(v=>v.estimate).filter(v=>v!=null)
  return amounts.length?amounts.reduce((s,n)=>s+n,0):null
})
const ignored=computed(()=>work.value.records.filter(e=>e.day===day.value && e.carCode===car.value && !e.parent).length)
const hasStation=computed(()=>sequence.value.some(v=>v.type==='station'||v.type==='disposal'))
const markers=computed(()=>sequence.value.map(v=>({id:String(v.order),title:v.name,
  longitude:v.events[0].longitude,latitude:v.events[0].latitude})))
const links=computed(()=>markers.value.slice(1).map((g,i)=>({p:markers.value[i],g})))
const player=ref(),playingOrder=ref(0)
watch(playingOrder,async order=>{
 if(!order)return
 await nextTick()
 const list=page.value?.querySelector('.visits'),row=list?.querySelector('.visit.playing')
 if(row){
  const top=row.getBoundingClientRect().top-list.getBoundingClientRect().top
  if(top<0||top+row.offsetHeight>list.clientHeight)list.scrollTop+=top-list.clientHeight/3
 }
})
function moveVehicle(p,follow){map.value?.moveVehicle(p,follow)}
function select(id,focus=false){
  const v=sequence.value.find(v=>String(v.order)===id)
  if(v)player.value?.seek(v.start)
  selected.value=id
  if(focus)map.value?.focusHotspot(id)
  else nextTick(()=>page.value.querySelector('.visit.selected')?.scrollIntoView({block:'nearest'}))
}
function boundary(e,event){
  if(event.target.value)work.value.boundaries[e.eventId]=event.target.value
  else delete work.value.boundaries[e.eventId]
  selected.value=''
}
function adjacent(i,e){
  const prev=sequence.value[i-1]
  if(!prev || prev.key!==e.parent)return false
  return !work.value.records.some(r=>r.carCode===e.carCode && r.day===e.day && r.start>=prev.end && r.start<e.start && r.parent!==e.parent)
}
function openDay(i,r){
  detail.value=!!r.location
  selected.value=''
  const v=(detail.value?stats.value.steps:stats.value.visits).find(v=>v.key===r.key && (!detail.value || v.location===r.location) && v.day===work.value.days[i].day)
  dayIndex.value=i
  if(v)car.value=v.car
  tab.value=tabs[1]
  if(v)nextTick(()=>select(String(v.order)))
}
const track=ref([]),gpsNotice=ref(''),gpsBusy=ref(false)
let gpsRun=0
watch([day,car,work],()=>{
  gpsRun++;track.value=[];gpsNotice.value='';gpsBusy.value=false;selected.value=''
})
async function toggleGps(){
  if(track.value.length){track.value=[];gpsNotice.value='';return}
  const run=++gpsRun
  gpsBusy.value=true
  try{
    const {unitId,routeId}=work.value.params
    const query=new URLSearchParams({unitId,routeId,day:day.value,carCode:car.value})
    const data=await props.api('/api/flow-analysis/vehicle-gps-track?'+query)
    if(run!==gpsRun)return
    track.value=data.points || []
    gpsNotice.value=track.value.length?'点击访问编号可跳转到访时间。蓝线覆盖所选自然日，夜班跨日部分不在此轨迹中。':'当天没有 GPS 轨迹。'
  }catch(e){if(run===gpsRun)gpsNotice.value=e.message}
  finally{if(run===gpsRun)gpsBusy.value=false}
}
const positionSearch=ref(''),focused=ref(null),positionDraft=ref(null),positionDialog=ref()
const allPositions=computed(()=>stats.value.rows.flatMap(r=>r.locations.map(l=>({...l,key:r.key,parentName:r.name}))))
const frequencySearch=ref(''),unconfirmed=ref(false),conflictsOnly=ref(false)
const conflict=r=>['频次冲突','节奏待核','待定日期','登记有变化'].includes(comparison(r))
const planning=computed(()=>!matrixDetail.value)
const collections=computed(()=>stats.value.rows.filter(r=>r.type==='collect'))
const filteredMatrix=computed(()=>matrixDetail.value?allPositions.value:collections.value.filter(r=>
 !planning.value||(r.name.includes(frequencySearch.value)&&(!unconfirmed.value||!r.schedule)&&(!conflictsOnly.value||conflict(r)))))
const matrixHeaders=computed(()=>[
 [['name','收运点']],
 ...(planning.value?[[['configured','公司登记']]]:[]),
 [['history','历史到访规律'],['errors','偏差']],
 ...(planning.value?[[['comparison','登记与历史']],[['plan','规划频次'],['status','状态']]]:[]),
 [['active','天'],['count','次']],
 [['meanGap','平均'],['medianGap','中位'],['longest','最长间隔（天）']]
])
const sortKey=ref(''),sortDirection=ref(1)
function toggleSort(key){
 if(sortKey.value!==key){sortKey.value=key;sortDirection.value=1}
 else if(sortDirection.value===1)sortDirection.value=-1
 else sortKey.value=''
}
function sortIcon(key){return sortKey.value!==key?'↕':sortDirection.value===1?'↑':'↓'}
watch([work,matrixDetail],()=>{sortKey.value=''})
const matrixRows=computed(()=>sortFrequencyRows(filteredMatrix.value,sortKey.value,sortDirection.value))
const frequencyBatch=ref(),frequencyKeys=ref([]),batchNote=ref('')
const picked=computed(()=>matrixRows.value.filter(r=>frequencyKeys.value.includes(r.key)))
watch([work,tab,matrixDetail,frequencySearch,unconfirmed,conflictsOnly],()=>{
 frequencyKeys.value=[]
 batchNote.value=''
})
const ratioMin=ref(3),ratioUndo=ref([])
const ratioList=computed(()=>ratioSchedules(picked.value.length?picked.value:matrixRows.value,work.value.days,ratioMin.value))
watch(work,()=>{ratioUndo.value=[]})
function applyRatio(){
 const list=ratioList.value
 const points=new Map(work.value.points.map(p=>[p.key,p]))
 const undo=[]
 for(const {key,schedule} of list){
  const point=points.get(key)
  if(!point||point.schedule)continue
  const previous=point.schedule
  point.schedule=schedule
  undo.push({point,previous,applied:point.schedule})
 }
 ratioUndo.value=undo
 frequencyKeys.value=[]
 batchNote.value='已折算并确认 '+undo.length+' 个位置，仅本方案生效'
}
function undoRatio(){
 let count=0
 for(const {point,previous,applied} of ratioUndo.value){
  if(point.schedule!==applied)continue
  point.schedule=previous
  count++
 }
 batchNote.value='已撤销 '+count+' 个位置的折算，保留后续手动修改'
 ratioUndo.value=[]
}
function invertFrequency(){
 frequencyKeys.value=matrixRows.value.filter(r=>!frequencyKeys.value.includes(r.key)).map(r=>r.key)
}
function finishBatch({count,skipped}){
 frequencyKeys.value=skipped
 batchNote.value='已调整 '+count+' 个位置'+(skipped.length?'，跳过 '+skipped.length+' 个（保留勾选）':'')
}
const suggested=computed(()=>matrixRows.value.filter(canConfirm))
function confirmHistory(){
 const points=new Map(work.value.points.map(p=>[p.key,p]))
 for(const r of suggested.value)points.get(r.key).schedule=historical(r)
}
const positions=computed(()=>allPositions.value
 .filter(l=>(l.parentName+l.location+l.name).toLowerCase().includes(positionSearch.value.toLowerCase())))
const history=computed(()=>stats.value.steps.filter(v=>v.key===focused.value.key && v.location===focused.value.location && v.estimate!==undefined))
function focusHistory(l){
 focused.value=l
 nextTick(()=>page.value.querySelector('.history')?.scrollIntoView({block:'nearest'}))
}
function showStep(v){
 detail.value=true
 dayIndex.value=work.value.days.findIndex(d=>d.day===v.day)
 car.value=v.car
 tab.value=tabs[1]
 nextTick(()=>{
   select(String(v.order),true)
   page.value.querySelector('.visit.selected')?.scrollIntoView({block:'nearest'})
 })
}
function editPosition(l){
 const row=rowMap.value.get(l.key)
 if(row?.locations.length===1)return edit(row)
 positionDraft.value=clone(l)
 positionDialog.value.showModal()
 positionDialog.value.scrollTop=0
}
function applyPosition(){
 const l=positionDraft.value
 const p=work.value.points.find(p=>p.key===l.key)
 p.positionSettings[l.location]={name:l.name,rules:l.custom?clone(l.rules):null}
 positionDialog.value.close()
}
const editor=ref(),draft=ref(null),choice=ref('auto'),manual=ref({})
function edit(r){
  draft.value=clone(r.type==='collect'?r:analyzeWork({...work.value,
    points:work.value.points.map(p=>p.key===r.key?{...p,type:'collect'}:p)
  }).rows.find(p=>p.key===r.key))
  draft.value.type=r.type
  if(!draft.value.bins.length)draft.value.bins.push(newBin())
  choice.value=r.useConfig?'config':r.manual?'manual':'auto'
  manual.value=clone(r.adopted || {period:1,count:1})
  editor.value.showModal()
  editor.value.scrollTop=0
}
const draftVolume=computed(()=>draft.value.bins.reduce((s,b)=>s+b.liter*b.count,0))
const draftShare=computed(()=>draftVolume.value ? draftVolume.value/draft.value.locations.length : null)
const preview=computed(()=>{
  const r=draft.value
  const f=choice.value==='manual'?manual.value:choice.value==='config'?r.configured:r.automatic
  const volume=draftVolume.value
  if(choice.value==='auto' && r.locations.length && volume){
    return draftShare.value*r.locations.reduce((s,l)=>s+(r.repeatVisits?l.count:l.active),0)/total.value.days
  }
  return f?.period>0 && volume?volume*f.count/f.period:null
})
function apply(){
  const r=draft.value
  const p=work.value.points.find(p=>p.key===r.key)
  if(!r.name.trim())return
  p.name=r.name.trim()
  p.type=r.type
  if(p.type==='collect'){
    p.rules=clone(r.rules)
    p.repeatVisits=!!r.repeatVisits
    p.bins=clone(r.bins)
    p.useConfig=choice.value==='config'
    p.manual=choice.value==='manual'?clone(manual.value):null
  }
  editor.value.close()
}
function setGap(e){
  if(e.target.value && e.target.validity.valid)work.value.mergeMinutes=+e.target.value
  e.target.value=work.value.mergeMinutes
  selected.value=''
}

function saveGpsRepair({id,value}){
 const repairs={...work.value.gpsRepairs}
 if(value)repairs[id]=value
 else delete repairs[id]
 work.value.gpsRepairs=repairs
}

let autoTimer,autoId='auto-'+newId()
watch(work,()=>{
  dirty.value=true
  clearTimeout(autoTimer)
  autoTimer=setTimeout(()=>{if(dirty.value&&!busy.value)save(true)},1800)
},{deep:true,flush:'sync'})
onBeforeUnmount(()=>clearTimeout(autoTimer))
function leave(){return !dirty.value || window.confirm('当前作业方案有未保存修改，确定离开？')}
function back(){if(leave())emit('back')}
async function refresh(){
  versions.value=(await listWork()).filter(v=>v.sourceId===props.sourceId).sort((a,b)=>b.time-a.time)
}
async function open(id){
  if(!leave())return
  busy.value=true;error.value=''
  try{
    let data
    if(id){
      const saved=await readWork(id)
      data=saved.work
      if(data.points.some(p=>!p.rules||p.libraryPointId&&!p.savedFields)){
        const plan=await readPlan(props.sourceId)
        if(data.points.some(p=>!p.rules))restoreRules(data,plan)
        if(data.libraryId){
          const old=new Map(prepareWork(plan).points.map(p=>[p.libraryPointId,p]))
          for(const p of data.points)if(p.libraryPointId&&!p.savedFields&&old.has(p.libraryPointId)){
            p.savedFields=settingsOf(old.get(p.libraryPointId))
          }
        }
      }
    }else{
      const plan=await readPlan(props.sourceId)
      const {summary,ownership,source}=plan
      const params=source.task.result.parameters
      const routeId=summary.targetId || (ownership.mode==='source'?params.routeId:ownership.job)
      const unitId=ownership.cache[routeId]?.unitId || (routeId===params.routeId?params.unitId:ownership.company)
      let config=[]
      try{
        const q=new URLSearchParams({unitId,routeId,startDate:params.startDate,endDate:params.endDate})
        config=await props.api('/api/flow-analysis/configured-points?'+q)
      }catch(e){error.value='岗位配置频次加载失败，仍可采用历史或手填频次。'+e.message}
      data=prepareWork(plan,config)
    }
    await workspace(data,props.api)
    matrixDetail.value=false;frequencySearch.value='';unconfirmed.value=false;conflictsOnly.value=false
    focused.value=null;positionSearch.value='';detail.value=false
    autoId='auto-'+newId()
    work.value=data;dayIndex.value=0;car.value=data.params.carCodes[0];tab.value=tabs[0]
    keyword.value='';missingOnly.value=false;dirty.value=false;version.value=id
    message.value=id?'已打开作业版本':'已从归属结果生成，修改后自动保存'
  }catch(e){error.value=e.message}
  finally{busy.value=false}
}
const payload=()=>clone({work:work.value,result:stats.value})
async function save(auto=false){
  clearTimeout(autoTimer)
  if(!auto){busy.value=true;autoId='auto-'+newId()}
  try{
    const time=Date.now(),id=auto?autoId:newId()
    const meta={time,id,auto,sourceId:props.sourceId,name:work.value.name || work.value.sourceName}
    const data=payload()
    const status=await saveWork(meta,{meta,...data})
    if(auto&&id!==autoId)return
    version.value=id
    dirty.value=JSON.stringify(data.work)!==JSON.stringify(work.value)
    message.value=status+' · '+new Date(time).toLocaleString()
    await refresh()
    return !dirty.value
  }catch(e){error.value='保存失败：'+e.message}
  finally{if(!auto)busy.value=false}
}
function download(){
  const a=document.createElement('a')
  a.href=URL.createObjectURL(new Blob([JSON.stringify(payload())],{type:'application/json'}))
  a.download='岗位作业分析-'+work.value.name+'.json';a.click()
  setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
onMounted(async()=>{
  page.value.scrollIntoView({block:'start'})
  try{await refresh()}catch(e){error.value=e.message;return}
  await open(versions.value[0]?.id || '')

})
</script>
<style scoped>
.work{display:grid;gap:14px;min-width:0;grid-template-columns:minmax(0,1fr);padding-bottom:120px;font-size:13px;color:#183554}
.work .panel,.metrics article{padding:18px;min-width:0;background:white;border:1px solid #dbe4ef;border-radius:10px}
.work h2,.work h3,.work h4{margin:0}.work h2{font-size:19px}.work h3,.work h4{margin:14px 0}
.bar{display:flex;align-items:center;gap:9px;flex-wrap:wrap}.stretch{flex:1}
.work input:not([type=checkbox]),.work select,.work button{font:inherit;border:1px solid #cddbed;border-radius:6px;background:white;color:inherit;padding:7px 10px;max-width:300px}
.work button:hover,.work button.selected,.clickable:hover{background:#f0f7ff;cursor:pointer}
.work button.active,.work button.primary{background:#145fc4;border-color:#145fc4;color:white}
.work button.link{color:#145fc4;background:none;border:none;padding:3px 0}
.work button:disabled{opacity:.45;cursor:default}.work input[type=number]{width:90px}
.work p,.work small,.sub{font-size:12px;color:#617995;line-height:1.7}
.work [role=alert],.warn{color:#a64b05}.work summary{cursor:pointer;color:#1461ba}
.metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}
.metrics article{display:grid;gap:7px}.metrics b{font-size:23px;color:#134d88}
.scroll{overflow:auto;max-height:65vh}.work table{width:100%;white-space:nowrap;border-collapse:separate;border-spacing:0;font-size:13px}
.work td,.work th{border-bottom:1px solid #e4edf6;text-align:left;padding:10px}
.work th{background:#f0f5fc;position:sticky;top:0;z-index:2}
.work tr>*:first-child{position:sticky;left:0;background:white;z-index:1}
.work thead tr>th:first-child{z-index:3;background:#f0f5fc}
.work .value{font-weight:bold;color:#006d65}
.work .matrix td,.work .matrix th{text-align:center;padding:4px}
.work .matrix td:first-child{text-align:left}
.matrix th .sortField{font:inherit;color:inherit;border:0;background:transparent;padding:2px 0}
.matrix th .sortField span{font-size:11px;color:#8195ac}
.matrix th .sorting,.matrix th .sorting span,.matrix th .sortField:hover{color:#075dc9;background:#dfecff}
.matrix :where(td) button:not(.link){width:43px;height:30px;padding:0;border:none;background:#f8fafc}
.matrix button.different{box-shadow:inset 0 0 0 2px #ed8c26}
.matrix button.one{background:#dbeafe;color:#1556a1}.matrix button.many{background:#2264c9;color:white}.matrix button.na{background:#e3e7ec;color:#64748b}
.split{display:grid;grid-template-columns:1.6fr minmax(340px,1fr);gap:15px}
.visits{max-height:615px;overflow:auto}.toolbar{margin:14px 0}
.work .visit{display:grid;grid-template-columns:30px 1fr auto;align-items:center;text-align:left;border:0;border-bottom:1px solid #e5edf6;width:100%;max-width:none;padding:10px}
.visit span:last-child{text-align:right}.visit small,.route small{display:block}.visit b{color:#145fc4}
.history{max-height:32vh}.work .selected{background:#eff6ff}.work dialog form>.bar:last-child{position:sticky;bottom:-20px;background:white;z-index:4;padding:12px 0;border-top:1px solid #e1e9f5}
.parts{background:#f5f8fd;padding:10px;line-height:2.4}.route button{text-align:left}
.work dialog{border:1px solid #dbe4ef;border-radius:12px;color:inherit;padding:20px;width:min(620px,92vw);max-height:86vh;overflow:auto}
dialog form{grid-template-columns:minmax(0,1fr)}dialog .scroll{max-height:30vh}dialog::backdrop{background:#152e5060}form{display:grid;gap:12px}
@media(max-width:1000px){.metrics{grid-template-columns:repeat(2,1fr)}.split{grid-template-columns:1fr}}
.work .visit.playing{box-shadow:inset 4px 0 #09785f;background:#dcf6ee}
</style>
