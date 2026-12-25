<template>
 <WorkAnalysis v-if="workId" :source-id="workId" :open-library="toLibrary" :api="api" @back="workId=''" />
 <div v-show="!workId" class="parking-analysis">
  <section class="panel parking-filter">
   <div class="parking-heading"><div><h2>停车点位分析</h2><p>从岗位执行车辆的多天停车记录中，发现反复停靠的位置</p></div><div class="parking-buttons"><button :disabled="busy || loading || (!routeId && !companyOnly) || !selectedCars.length || !dateValid || (matchMode && !libraryId)" @click="start">{{busy?'正在分析…':'开始停车分析'}}</button><button v-if="busy" class="danger" @click="cancel">停止</button><button class="secondary" :disabled="!result" @click="download">导出分析数据</button></div></div>
   <div class="parking-fields">
    <label><span>项目公司<ParameterHelp name="项目公司" text="先选择来源岗位所属的项目公司，可输入公司名称筛选。" /></span><input v-model="companyKeyword" :disabled="busy" placeholder="输入公司名称查找" @input="clearCompany" /><select v-model="unitId" :disabled="busy" @change="companyChanged"><option value="">请选择项目公司</option><option v-for="c in filteredCompanies" :key="c.id" :value="String(c.id)">{{c.depName}}</option></select></label>
    <label><span>来源岗位<ParameterHelp name="来源岗位" text="选择岗位后，将正式配置的班次起止时间自动带入每日时间，可手动修改或清空。车辆来自该岗位在所选日期范围内的真实执行流水。" /></span><select v-model="sourceChoice" :disabled="busy || !unitId || loading" @change="jobChanged"><option value="">请选择岗位</option><option value="company">不限定岗位 · 按公司流水选车</option><option v-for="j in jobs" :key="j.id" :value="String(j.id)">{{j.routeName}}{{j.frequencyName?' · '+j.frequencyName:''}}</option></select></label>
    <label><span>开始日期<ParameterHelp name="开始日期" text="查询开始日期，包含当天。日期范围最多62天；时间均按北京时间处理。" /></span><input v-model="form.startDate" type="date" :max="today" :disabled="busy" @change="loadVehicles" /></label>
    <label><span>结束日期<ParameterHelp name="结束日期" text="查询结束日期，包含当天，不能晚于今天。当天尚未结束的岗位流水可能缺少有效收车时间。" /></span><input v-model="form.endDate" type="date" :max="today" :disabled="busy" @change="loadVehicles" /></label>
   </div>
   <p v-if="companyOnly" class="parking-note">按该公司所有岗位流水列车，默认不勾选。仅岗位执行时段取所选车在该公司各流水时段的并集。分析后可另选蒙层。</p>
   <div class="parking-buttons">
    <label><input type="checkbox" v-model="matchMode" :disabled="busy" @change="invalidate();loadLibraries(false)"> 匹配已有作业点位库</label>
    <template v-if="matchMode">
     <select aria-label="作业点位库" v-model="libraryId" :disabled="busy" @change="invalidate">
      <option value="">选择点位库</option><option v-for="l in libraries" :value="l.id" :key="l.id">{{l.name}} · {{l.cars}} · {{l.date_start}} 至 {{l.date_end}}</option>
     </select>
     <small>{{libraryError || '按库内半径逐条匹配，标黑范围最多 15 米。仅剩余停车使用下方聚合半径、天数和次数门槛。'}}</small>
    </template>
   <small v-if="!matchMode&&libraryError">{{libraryError}}</small>
   </div>
   <div class="parking-vehicles"><div><strong>执行车辆<ParameterHelp name="执行车辆" text="按所选公司、岗位和日期的真实流水列出执行车辆，支持单选、多选，默认全选；替班车有对应流水时也会列出。次数与天数统计只使用勾选车辆。" /></strong><span>根据来源和日期查询执行流水，支持单选、多选</span><button class="secondary" :disabled="busy || loading" @click="selectedCars=vehicles.map(v=>v.carCode);invalidate()">全选</button><button class="secondary" :disabled="busy || loading" @click="selectedCars=[];invalidate()">清空</button></div><label v-for="v in vehicles" :key="v.carCode"><input v-model="selectedCars" type="checkbox" :value="v.carCode" :disabled="busy || loading" @change="invalidate" /><b>{{v.carCode}}</b><small>{{v.recordCount}}条流水 · {{v.activeDays}}个执行日</small></label><p v-if="!vehicles.length">{{loading?'正在读取执行车辆…':'选择岗位和有效日期后显示执行车辆'}}</p></div>
   <div class="parking-fields parking-parameters">
    <label><span>最短停车（分钟）<ParameterHelp name="最短停车（分钟）" text="按岗位时段和每日时间截取后，停车片段达到该时长即计入。例如填 2 分钟，恰好 120 秒也计入。" /></span><input v-model.number="form.stopMinutes" type="number" min="1" max="120" step="1" :disabled="busy" @change="invalidate" /></label>
    <label><span>点位聚合半径（米）<ParameterHelp name="点位聚合半径（米）" text="停车点到候选热点中心的距离须严格小于该半径才可归组。中心会随成员移动，最终部分成员可能超界；可结合最大半径和分散警告检查。" /></span><input v-model.number="form.radius" type="number" min="5" max="1000" :disabled="busy" @change="invalidate" /></label>
    <label><span>最少出现天数<ParameterHelp name="最少出现天数" text="聚合后按出现的自然日数量筛选热点。同一天多次停车或多辆车停车只计一天；未达门槛的位置在日期和归属视角仍可查看。" /></span><input v-model.number="form.minDays" type="number" min="1" max="62" :disabled="busy" @change="invalidate" /></label>
    <label><span>最少停车次数<ParameterHelp name="最少停车次数" text="聚合后按有效停车事件总次数筛选热点。同一天可以计多次；此条件与最少出现天数同时生效。" /></span><input v-model.number="form.minCount" type="number" min="1" :disabled="busy" @change="invalidate" /></label>
    <label><span>分析时段<ParameterHelp name="分析时段" text="仅岗位执行时段：按该岗位流水的实际出车、收车时间过滤，不读取岗位名称中的班次时间；重叠时段合并。若流水记为00:00—23:59:59，过滤仍接近全天，页面会提示；缺少有效出收车时间的流水会跳过。执行日车辆全天：查询该岗位有执行记录日期的车辆全天停车。每日时间默认带入岗位当前正式班次配置，可手动调整；只要每日时间非空，两种模式都会再与它取交集。" /></span><select v-model="form.scope" :disabled="busy" @change="invalidate"><option value="job">仅岗位执行时段</option><option value="day">执行日车辆全天</option></select></label>
    <label><span>聚合方式<ParameterHelp name="聚合方式" text="最近中心＋迭代校正：先将停车点加入半径内最近的热点并更新平均坐标，再最多8轮重新分配到最近中心、重算中心，归属不变时提前结束。旧算法：半径内有多个候选时优先加入停车次数最多的组。两者均不自动合并已形成的热点，也不保证全局最优。" /></span><select v-model="form.algorithm" :disabled="busy" @change="invalidate"><option value="nearest">最近中心 + 迭代校正</option><option value="legacy">旧算法：高频组优先</option></select></label>
   </div>
   <div class="parking-time-filter"><strong>每日时间（可选）<ParameterHelp name="每日时间" text="选择岗位时自动读取正式配置的班次起止时间，不解析岗位名称。可手动调整，切换日期不会覆盖手动值，切换岗位会重新带入。使用的是当前配置，不代表历史每日排班。为查询范围内每一天设置重复时间窗口，例如02:00—11:00。必须同时填写开始和结束；留空表示不限，结束早于开始表示跨午夜。它与岗位执行时段取交集：流水01:30—12:00、每日02:00—11:00，最终只分析02:00—11:00。流水若记成全天，可用此项收窄到实际班次；切换全天模式后仍受此项限制。" /></strong><input v-model="form.dailyStart" aria-label="每日开始时间" type="time" :disabled="busy" @change="invalidate" /><span>至</span><input v-model="form.dailyEnd" aria-label="每日结束时间" type="time" :disabled="busy" @change="invalidate" /><button class="secondary" :disabled="busy" @click="form.dailyStart='';form.dailyEnd='';invalidate()">不限</button><small>{{dailyTimeHint}}</small></div>
   <p class="parking-note">一次最多62天、186个车辆日。岗位时段使用流水出收车时间，重叠时段合并；“全天”仅查询该岗位有执行记录的日期。停车热点用于分析停靠行为。</p>
   <p v-if="!dateValid" class="parking-error">请选择不晚于今天的有效日期范围，最多62天。</p>
   <p v-if="error" class="parking-error" role="alert">{{error}}</p>
  </section>
  <section v-if="task" class="panel parking-progress" role="status"><div><strong>{{task.message}}</strong><span>{{task.completed || 0}} / {{task.total || 0}} 个车辆日</span></div><progress :value="terminal?100:task.total?Math.round(task.completed/task.total*95):2" max="100"></progress><p v-if="task.status==='PARTIAL' || task.status==='FAILED'" class="parking-error">部分车辆日期查询失败，本次结果未覆盖全部所选数据。</p></section>
  <template v-if="result">
   <section class="parking-summary">
    <article><span>有效停车事件</span><strong>{{result.eventCount}}</strong></article>
    <article><span>{{result.matching?'匹配、待确认及新热点':'筛选后停车热点'}}</span><strong>{{groups.length}}</strong></article>
    <article><span>查询成功 / 失败车辆日</span><strong>{{result.successfulVehicleDays}} / {{result.failedVehicleDays}}</strong></article>
    <article><span>{{viewMode==='ownership'?'归属分析位置数':viewMode==='hotspot'?'选中热点出现天数':'选中日期停车次数'}}</span><strong>{{viewMode==='ownership'?ownership?.model?.locations.length:viewMode==='hotspot'?(selected?.dayCount || '—'):(selectedDay?.count ?? '—')}}</strong></article>
   </section>
   <p v-if="result.fullDayWindows && result.parameters.scope==='job'" class="parking-error">有{{result.fullDayWindows}}条岗位流水覆盖近全天，流水时段无法区分其他班次。{{result.parameters.dailyStart?'本次已叠加每日时间过滤。':'可填写“每日时间”进一步筛选。'}}</p>
   <p v-if="result.invalidWindows" class="parking-error">有{{result.invalidWindows}}条岗位流水缺少有效出收车时段。{{result.parameters.scope==='job'?'本次已跳过这些时段，可能包括尚未结束的当日流水；可切换全天模式查询。':'全天模式按执行日期回退查询。'}}</p>
   <p class="parking-note">本次：{{result.parameters.startDate}} 至 {{result.parameters.endDate}} · {{result.parameters.radius}}米 · 停车≥{{result.parameters.stopMinutes}}分钟 · {{result.parameters.scope==='job'?'岗位流水时段':'执行日全天'}}{{result.parameters.dailyStart?' · 每日 '+result.parameters.dailyStart+'—'+result.parameters.dailyEnd:''}}。出现天数按自然日去重，多车同一天只算一天。</p>
   <div class="parking-view-bar">
    <div class="parking-view-switch" role="tablist" aria-label="停车分析查看视角">
     <button type="button" role="tab" :aria-selected="viewMode==='hotspot'" :class="{active:viewMode==='hotspot'}" @click="switchView('hotspot')">按热点看</button>
     <button type="button" role="tab" :aria-selected="viewMode==='date'" :class="{active:viewMode==='date'}" @click="switchView('date')">按日期看</button>
     <button v-if="ownership?.model" type="button" role="tab" :aria-selected="viewMode==='ownership'" :class="{active:viewMode==='ownership'}" @click="switchView('ownership')">按岗位归属看</button>
    </div>
    <span>{{viewMode==='ownership'?'可随时保存，无需逐日检查。':viewMode==='hotspot'?'选择位置，对比多天停车时间；点击时间图日期查看当天所有位置。':'选择日期，查看当天所有停车；点击热点名称查看它的多天记录。'}}</span>
   </div>
   <p v-if="viewMode==='date' && !Array.isArray(result.events)" class="parking-error">此旧结果仅包含已达热点门槛的记录，重新分析后可查看当天全部停车。</p>
   <p v-if="viewMode==='date' && overnight" class="parking-note">夜班按班次开始日归类，凌晨记录归前一天；查询范围首尾可能只覆盖部分班次。</p>
   <details v-if="result.matching" class="parking-note">
    <summary style="cursor:pointer">{{result.library.name}} · 匹配 {{result.matching.matched}} 条 · 待确认 {{result.matching.pending}} 条 · 未匹配 {{result.matching.unmatched}} 条，形成 {{result.matching.newGroups}} 个热点 · 标黑排除 {{result.matching.skipped.length}} 条（展开恢复）</summary>
    <p>恢复仅影响本次分析，记录会重新参与聚类。可在归属地图手动指定点位。</p>
    <button v-if="result.matching.skipped.length" :disabled="recalculating" @click="applyExclusions(exclusionRules,[...result.matching.restored,...result.matching.skipped.map(e=>e.eventId)])">恢复全部标黑记录</button>
    <button v-if="result.matching.restored.length" :disabled="recalculating" @click="applyExclusions(exclusionRules,[])">重新应用标黑规则（已恢复 {{result.matching.restored.length}} 条）</button>
    <div style="max-height:220px;overflow:auto">
     <div v-for="e in result.matching.skipped" :key="e.eventId">
      <button :disabled="recalculating" @click="applyExclusions(exclusionRules,[...result.matching.restored,e.eventId])">恢复</button>
      {{e.carCode}} · {{new Date(e.startTime+28800000).toISOString().slice(0,19).replace('T',' ')}} · {{e.code}} {{e.pointName}} · {{n(e.distance)}} 米
     </div>
    </div>
   </details>
   <section v-if="exclusionRules.length || recalculating || exclusionError" class="parking-exclusions" aria-label="本次排除">
    <strong>本次排除</strong>
    <span v-if="recalculating" role="status">正在重新统计…</span>
    <span v-else>已排除 {{result.removedEventCount || 0}} 次计入停车</span>
    <button v-for="rule in exclusionRules" :key="rule.key" type="button" :disabled="recalculating" @click="applyExclusions(exclusionRules.filter(item=>item.key!==rule.key))">恢复 {{rule.label}}</button>
    <button v-if="exclusionRules.length" type="button" :disabled="recalculating" @click="applyExclusions([])">全部恢复</button>
    <p v-if="exclusionError" role="alert">{{exclusionError}}</p>
   </section>
  </template>
  <p v-if="suspended && !busy && !result" class="parking-error">上次分析有未保存的调整。<button @click="restore(suspended)">回到上次分析</button></p>
  <ParkingOwnership ref="ownership" :api="api" :companies="companies" :result="result" :source-points="planPoints"
   :source-name="sourceName" :locked="busy || loading || recalculating" :active="viewMode==='ownership'" :snapshot="snapshot"
   @work="toLibrary=false;workId=$event" @library="toLibrary=true;workId=$event" @view="switchView" @restore="restore" @day="openDate" />
  <template v-if="result">
   <template v-if="viewMode!=='ownership'">
   <div class="parking-results">
    <ParkingMap ref="parkingMap" :active-event="selectedParkingEvent" :groups="mapGroups" :selected="mapSelectedId" :raw="showRaw?detailEvents.filter(e=>!e.excludedReason):[]" :excluded="visibleExcluded" :plan="showPlan && ownership?.model?ownership.mappable:[]" :radius="Number(result.parameters.radius)" @select="selectMapHotspot" @clear-selection="clearMapSelection" />
    <section class="panel parking-hotspots">
     <div class="parking-list-head"><h3>{{viewMode==='hotspot'?'热点列表':'日期列表'}}</h3><label><input v-model="showRaw" type="checkbox" />{{viewMode==='hotspot'?'选中热点原始停车':'当天原始停车'}}</label><label><input v-model="showPlan" type="checkbox" />蒙层点</label></div>
     <p v-if="planWarning" class="parking-error">{{planWarning}}</p>
     <template v-if="viewMode==='hotspot'">
      <p v-if="!groups.length" class="parking-note">当前条件下没有停车热点，可切换“按日期看”查看未达门槛的停车。</p>
      <div class="parking-table-scroll"><table><thead><tr><th>热点</th><th>天数</th><th>次数</th><th>中位时长</th><th>最大半径</th></tr></thead><tbody>
       <tr v-for="g in groups" :key="g.id" :class="{selected:selectedId===g.id}" tabindex="0" @click="selectListHotspot(g.id)" @keydown.enter="selectListHotspot(g.id)"><td>{{g.id}} {{g.libraryName}} <span v-if="g.dispersed" title="组内有停车点超出聚合半径">⚠</span></td><td>{{g.dayCount}}</td><td>{{g.count}}</td><td>{{n(g.medianMinutes)}}分</td><td>{{n(g.maxRadiusMeters)}}米</td></tr>
      </tbody></table></div>
     </template>
     <template v-else>
      <label><input v-model="showExcluded" type="checkbox" :disabled="!Array.isArray(result.excludedEvents)" /> 显示未计入停车</label>
      <p v-if="showExcluded" class="parking-note">当天补充 {{visibleExcluded.length}} 条。仅展示车辆运行服务返回的未计入记录。{{result.supplementalFailures?'有 '+result.supplementalFailures+' 个车辆日补查失败。':''}}{{result.supplementalTruncated?'补充记录达到展示上限。':''}}</p>
      <p class="parking-note">{{overnight?'班次开始日':'自然日'}} · 包含未达热点门槛的停车，切换视角不会重新查询或改变统计。</p>
      <div class="parking-table-scroll"><table><thead><tr><th>{{overnight?'班次日期':'日期'}}</th><th>停车次数</th><th>达标热点</th><th>累计时长</th></tr></thead><tbody>
       <tr v-for="d in dateRows" :key="d.day" :class="{selected:selectedDate===d.day}" tabindex="0" @click="selectedDate=d.day" @keydown.enter="selectedDate=d.day"><td>{{d.day}}<small v-if="excludedDates.has(d.day)"> · 已排除</small></td><td>{{d.count}}</td><td>{{d.hotspotCount}}</td><td>{{n(d.totalMinutes)}}分</td></tr>
      </tbody></table></div>
     </template>
    </section>
   </div>
   <section v-if="viewMode==='hotspot'?!!selected:!!selectedDay" class="panel parking-detail">
    <div class="parking-heading"><div><h3>{{viewMode==='hotspot'?selected.id+' · 停车明细':selectedDate+' · 当天停车明细'}}</h3>
     <p v-if="viewMode==='hotspot'">{{selected.cars.join('、')}} · {{selected.dayCount}}天 / {{selected.count}}次 · 平均{{n(selected.averageMinutes)}}分钟 · 累计{{n(selected.totalMinutes)}}分钟</p>
     <p v-else>{{selectedDay.cars.join('、') || '无计入停车'}} · {{selectedDay.count}}次停车 · {{selectedDay.hotspotCount}}个达标热点 · 未达门槛记录{{selectedDay.hiddenCount}}次 · 累计{{n(selectedDay.totalMinutes)}}分钟</p>
    </div><span v-if="viewMode==='hotspot'">{{selected.longitude.toFixed(6)}}, {{selected.latitude.toFixed(6)}}</span></div>
    <div class="parking-exclusion-actions">
     <button v-if="ownership?.model && selected && viewMode==='hotspot'" @click="ownership.editGroups([selected.id])">调整整组归属</button>
     <button v-if="ownership?.model && selectedParkingEvent" @click="ownership.editEvent(selectedParkingEvent)">调整选中停车</button>
     <template v-if="viewMode==='date'">
      <button type="button" :disabled="recalculating || (!selectedDay.count && !excludedByDate.get(selectedDate)?.length && !excludedDates.has(selectedDate))" @click="toggleDayExclusion">{{excludedDates.has(selectedDate)?'恢复这一天':'排除整天'}}</button>
     </template>
     <template v-else>
      <button type="button" :disabled="recalculating" @click="excludeHotspot()">排除整个点位</button>
      <label>选一天 <select v-model="hotspotExclusionDay"><option value="">选择日期</option><option v-for="day in hotspotViewDays" :key="day">{{day}}</option></select></label>
      <button type="button" :disabled="recalculating || !hotspotViewDays.includes(hotspotExclusionDay)" @click="excludeHotspot(hotspotExclusionDay)">排除该点当天记录</button>
     </template>
    </div>
    <div v-if="viewMode==='hotspot'" class="parking-day-links"><span>{{overnight?'班次开始日期':'出现日期'}}：</span><button v-for="day in hotspotViewDays" :key="day" type="button" @click="openDate(day)">{{day}} ↗</button></div>
    <p v-if="viewMode==='hotspot' && selected.dispersed" class="parking-error">该组存在超过聚合半径的成员，请结合原始停车位置检查。半径约束归属过程，中心移动后成员可能超界。</p>
    <div v-if="selectedParkingEvent" class="parking-event-notice" role="status"><span><strong>地图已高亮本次停车</strong> · {{selectedParkingEvent.day}} · {{selectedParkingEvent.carCode}} · {{time(selectedParkingEvent.originalStartTime || selectedParkingEvent.startTime)}}—{{time(selectedParkingEvent.originalEndTime || selectedParkingEvent.endTime)}}</span><button class="secondary" @click="viewSelectedParking">查看地图</button><button class="secondary" @click="highlightedEvent=-1">清除选择</button></div>
    <ParkingTimeline v-if="detailEvents.length" :key="viewMode+':'+(viewMode==='hotspot'?selectedId:selectedDate)" :events="detailEvents" :parameters="result.parameters" :selected-index="highlightedEvent" :row-mode="viewMode==='hotspot'?'date':'hotspot'" :selected-date="selectedDate" @select-event="selectTimelineEvent" @select-date="openDate" @select-hotspot="openHotspot" />
    <p v-else-if="viewMode==='date' && excludedDates.has(selectedDate)" class="parking-note">这一天已排除，可在上方恢复。</p>
    <p v-else class="parking-note">当天没有计入本次分析的停车记录。可能未执行该岗位、记录未查询成功，或停车未满足时段与时长条件。</p>
    <div ref="detailTable" class="parking-table-scroll"><table><thead><tr><th>日期</th><th v-if="viewMode==='date'">位置</th><th v-if="ownership?.model">岗位归属 · 点击调整</th><th>车辆</th><th>开始时间</th><th>结束时间</th><th>停车时长</th><th>经度</th><th>纬度</th></tr></thead><tbody>
     <tr v-for="(e,i) in detailEvents" :key="e.eventId || i" :data-event-index="i" :class="{'parking-event-selected':highlightedEvent===i}" role="button" tabindex="0" :aria-label="'在地图高亮 '+e.day+' '+e.carCode+' '+time(e.startTime)+' 的停车位置'" :aria-pressed="highlightedEvent===i" @click="selectTimelineEvent(i)" @keydown.enter="selectTimelineEvent(i)" @keydown.space.prevent="selectTimelineEvent(i)">
      <td>{{e.day}}</td><td v-if="viewMode==='date'"><button v-if="e.hotspotVisible" class="parking-hotspot-link" @click.stop="openHotspot(e.hotspotId)" @keydown.enter.stop @keydown.space.stop>{{e.hotspotId}} ↗</button><span v-else-if="e.excludedReason">未计入 · {{e.excludedReason}}</span><span v-else>未达门槛{{e.hotspotId?' · '+e.hotspotId:''}}</span></td><td v-if="ownership?.model"><button class="parking-hotspot-link" @click.stop="ownership.editEvent(e)" @keydown.stop>{{ownership.label(e)}}</button></td><td>{{e.carCode}}</td><td>{{time(e.startTime)}}</td><td>{{time(e.endTime)}}</td><td>{{n(e.minutes)}}分钟</td><td>{{e.longitude.toFixed(6)}}</td><td>{{e.latitude.toFixed(6)}}</td>
     </tr>
    </tbody></table></div>
   </section>
   </template>
  </template>
  <section v-else-if="!busy" class="panel parking-empty"><h3>先选择项目公司和执行车辆</h3><p>选择日期和执行车辆，分析多天停车的重复位置。结果会显示热点分布、出现日期与每一次停车。</p></section>
 </div>
</template>
<script setup>
import {matchWorkLibrary} from '../workMatching.js'
const matchMode=ref(false),libraryId=ref(''),libraries=ref([]),libraryError=ref('')
let libraryRequest=0
function clearMatch(){
 libraryRequest++
 matchMode.value=false;libraryId.value='';libraryError.value=''
}
async function loadLibraries(automatic=false){
 const req=++libraryRequest
 if(!automatic&&!matchMode.value)return
 try{
  const list=await props.api('/api/work-libraries')
  if(busy.value||req!==libraryRequest)return
  libraries.value=list
  const same=list.filter(l=>String(l.unit_id)===String(unitId.value)&&String(l.route_id)===String(routeId.value))
  if(automatic){
   if(same.length===1){libraryId.value=same[0].id;matchMode.value=true}
   else if(same.length>1){matchMode.value=true;libraryError.value='该岗位有多个库，请选择本次使用的库。'}
   return
  }
  libraryError.value=list.length?'':'暂无作业点位库，请先从已保存的作业方案生成。'
  if(!list.some(l=>l.id===libraryId.value))libraryId.value=same.length===1?same[0].id:''
 }catch(e){if(req===libraryRequest)libraryError.value=e.message}
}
import { computed, watch, onMounted, onBeforeUnmount, reactive, ref } from 'vue'
import WorkAnalysis from './WorkAnalysis.vue'
import ParkingOwnership from './ParkingOwnership.vue'
import ParkingMap from './ParkingMap.vue'
import ParameterHelp from './ParameterHelp.vue'
import ParkingTimeline from './ParkingTimeline.vue'
import { parkingViewEvents, parkingDateRows, parkingViewDay } from '../parkingViews.js'
import { clockMinutes } from '../parkingTimeline.js'
const workId=ref(''),toLibrary=ref(false)
const viewMode=ref('hotspot'),selectedDate=ref(''),showExcluded=ref(false)
const exclusionRules=ref([]), recalculating=ref(false), exclusionError=ref(''), hotspotExclusionDay=ref('')
const excludedDates=computed(()=>new Set(exclusionRules.value.map(rule=>rule.date).filter(Boolean)))
const highlightedEvent=ref(-1),detailTable=ref(null),parkingMap=ref(null)
function selectTimelineEvent(index){
 highlightedEvent.value=index
 // 仅联动选择，不改变页面滚动位置。
}
function viewSelectedParking(){
 parkingMap.value?.focusEvent()
 parkingMap.value?.$el?.scrollIntoView({block:'start',behavior:'smooth'})
}
const props=defineProps({api:{type:Function,required:true}})
const dateString=d=>new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit'}).format(d)
const today=dateString(new Date()), monthAgo=dateString(new Date(Date.now()-29*86400000))
const form=reactive({startDate:monthAgo,endDate:today,stopMinutes:1,radius:50,minDays:2,minCount:2,scope:'job',algorithm:'nearest',dailyStart:'',dailyEnd:''})
const companies=ref([]), companyKeyword=ref(''), unitId=ref(''), jobs=ref([]), routeId=ref(''), vehicles=ref([]), selectedCars=ref([])
const loading=ref(false), busy=ref(false), error=ref(''), task=ref(null), selectedId=ref(''), planPoints=ref([]), planWarning=ref(''), showRaw=ref(true),showPlan=ref(true)
const ownership=ref(null),baseline=ref(null),companyOnly=ref(false)
const sourceChoice=computed({
 get:()=>companyOnly.value?'company':routeId.value,
 set:v=>{companyOnly.value=v==='company';routeId.value=companyOnly.value?'':v}
})
const sourceName=computed(()=>{
 const job=jobs.value.find(j=>String(j.id)===routeId.value)
 return [job?.unitName,job?.routeName,'#'+routeId.value].filter(Boolean).join(' · ')
})
function snapshot(){
 return {task:task.value,baseline:baseline.value,exclusions:exclusionRules.value,planPoints:planPoints.value,
  jobs:jobs.value,vehicles:vehicles.value,view:viewMode.value,date:selectedDate.value,selected:selectedId.value,showExcluded:showExcluded.value}
}
function restore(data){
 libraryRequest++
 const lib=data.task.result.library
 matchMode.value=!!lib;libraryId.value=lib?.id||''
 if(lib){libraries.value=[lib];loadLibraries()}
 suspended.value=null
 version++;loading.value=false;error.value='';planWarning.value='';companyKeyword.value='';resetExclusions()
 const params=data.task.result.parameters
 unitId.value=params.unitId;sourceChoice.value=params.routeId || 'company'
 for(const key of Object.keys(form))form[key]=params[key]
 jobs.value=data.jobs;vehicles.value=data.vehicles;selectedCars.value=[...params.carCodes]
 task.value={...data.task,taskId:null,message:'已打开保存的停车分析'}
 baseline.value=data.baseline;planPoints.value=data.planPoints;exclusionRules.value=data.exclusions
 exclusionSequence=Math.max(0,...data.exclusions.map(r=>Number(r.key.split(':')[1]) || 0))
 selectedId.value=data.selected;selectedDate.value=data.date;highlightedEvent.value=-1
 showExcluded.value=data.showExcluded;viewMode.value=data.view
}
async function replay(dates,ids){
 const original=baseline.value, params=original.parameters
 const removed=new Set(ids)
 const include=e=>!dates.includes(parkingViewDay(e,params))
 const events=original.events.filter(e=>include(e) && !removed.has(e.eventId))
 const replayed=await props.api('/api/parking-analysis/replay',{method:'POST',headers:{'Content-Type':'application/json'},
   body:JSON.stringify({...params,events})})
 return {...original,...replayed,excludedEvents:original.excludedEvents.filter(include),
   eventCount:events.length,hotspotCount:replayed.groups.length,removedEventCount:original.events.length-events.length}
}
let version=0, disposed=false, timer=null, resolveWait=null
function normalizeShiftTime(value){
 const m=String(value || '').trim().match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/)
 return m && Number(m[1])<24 && Number(m[2])<60 ? m[1].padStart(2,'0')+':'+m[2] : ''
}
const configuredShift=computed(()=>{
 const job=jobs.value.find(j=>String(j.id)===routeId.value)
 const start=normalizeShiftTime(job?.workBeginTime),end=normalizeShiftTime(job?.workEndTime)
 return start && end && start!==end ? {start,end} : null
})
const dailyTimeHint=computed(()=>{
 if(!routeId.value)return '选择岗位后自动带入正式班次；可手动调整或设为不限。'
 const shift=configuredShift.value
 const source=shift ? '岗位正式班次：'+shift.start+'—'+shift.end+'（当前配置）。' : '岗位未配置有效班次时间，可手动填写。'
 return source+' 每日时间与岗位流水时段取交集；结束早于开始表示跨午夜。'
})
function resetDailyTime(){form.dailyStart='';form.dailyEnd=''}
function jobChanged(){
 clearMatch()
 if(routeId.value)loadLibraries(true)
 const shift=configuredShift.value
 form.dailyStart=shift?.start || '';form.dailyEnd=shift?.end || ''
 return loadVehicles()
}
function toggleDayExclusion(){
 const date=selectedDate.value
 if(excludedDates.value.has(date)) {
  applyExclusions(exclusionRules.value.filter(rule=>rule.date!==date))
 } else {
  applyExclusions([...exclusionRules.value,{key:'day:'+date,date,label:date+' 整天'}])
 }
}
let exclusionSequence=0
function excludeHotspot(day){
 const group=selected.value
 if(!group)return
 const events=group.events.filter(event=>!day || parkingViewDay(event,result.value.parameters)===day)
 if(!events.length)return
 applyExclusions([...exclusionRules.value,{
  key:'hotspot:'+ ++exclusionSequence,
  label:group.id+(day?' · '+day:' 整个点位'),
  eventIds:events.map(event=>event.eventId)
 }])
}
async function applyExclusions(rules,restored=task.value?.result?.matching?.restored||[]){
 const source=task.value
 if(!source?.result || recalculating.value)return
 recalculating.value=true
 exclusionError.value=''
 try{
  const dates=rules.map(rule=>rule.date).filter(Boolean)
  const eventIds=[...new Set(rules.flatMap(rule=>rule.eventIds || []))]
  let updated
  if(source.result.library) updated=await matchWorkLibrary(baseline.value,source.result.library,rules,restored,props.api)
  else if(!source.taskId) updated=await replay(dates,eventIds)
  else updated=await props.api('/api/parking-analysis/tasks/'+source.taskId+'/recalculate',{
   method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({dates,eventIds})
  }).catch(e=>{if(e.message.includes('过期'))return replay(dates,eventIds);throw e})
  if(disposed || task.value!==source)return
  const currentMembers=new Set(selected.value?.events.map(event=>event.eventId) || [])
  let best=null, bestCount=0
  for(const group of updated.groups){
   const count=group.events.filter(event=>currentMembers.has(event.eventId)).length
   if(count>bestCount){best=group;bestCount=count}
  }
  task.value={...source,result:updated}
  exclusionRules.value=rules
  if(!dateRows.value.some(row=>row.day===selectedDate.value)) switchView(viewMode.value)
  selectedId.value=best?.id || ''
  dateHotspotId.value=''
  highlightedEvent.value=-1
 }catch(e){
  if(!disposed && task.value===source)exclusionError.value=e.message
 }finally{recalculating.value=false}
}
function resetExclusions(){
 exclusionRules.value=[]
 exclusionError.value=''
 hotspotExclusionDay.value=''
}
const result=computed(()=>task.value?.result), groups=computed(()=>result.value?.groups || []), selected=computed(()=>groups.value.find(g=>g.id===selectedId.value))
const allViewEvents=computed(()=>parkingViewEvents(result.value))
const dateRows=computed(()=>{
 const rows=parkingDateRows(allViewEvents.value,result.value?.parameters || {})
 const existing=new Set(rows.map(row=>row.day))
 const extraDates=showExcluded.value?[...excludedByDate.value.keys(),...excludedDates.value]:excludedDates.value
 for(const day of extraDates) {
  if(!existing.has(day))rows.push({day,events:[],count:0,hotspotCount:0,hiddenCount:0,totalMinutes:0,cars:[]})
 }
 return rows.sort((a,b)=>a.day.localeCompare(b.day))
})
const selectedDay=computed(()=>dateRows.value.find(d=>d.day===selectedDate.value))
const excludedByDate=computed(()=>new Map(parkingDateRows(result.value?.excludedEvents || [],result.value?.parameters || {}).map(row=>[row.day,row.events])))
const visibleExcluded=computed(()=>viewMode.value==='date' && showExcluded.value ? excludedByDate.value.get(selectedDate.value) || [] : [])
const detailEvents=computed(()=>{
 if(viewMode.value==='hotspot')return selected.value?.events || []
 return [...(selectedDay.value?.events || []),...visibleExcluded.value].sort((a,b)=>a.startTime-b.startTime)
})
const selectedParkingEvent=computed(()=>detailEvents.value[highlightedEvent.value] || null)
const overnight=computed(()=>{const p=result.value?.parameters || {},a=clockMinutes(p.dailyStart),b=clockMinutes(p.dailyEnd);return a!=null&&b!=null&&a>b})
const hotspotViewDays=computed(()=>[...new Set((selected.value?.events || []).map(e=>parkingViewDay(e,result.value?.parameters || {})))].sort())
const mapGroups=computed(()=>{
 if(viewMode.value==='hotspot')return groups.value
 const ids=new Set(detailEvents.value.filter(e=>e.hotspotVisible).map(e=>e.hotspotId))
 return groups.value.filter(g=>ids.has(g.id))
})
const dateHotspotId=ref('')
const mapSelectedId=computed(()=>{
 const id=viewMode.value==='date'
  ? (selectedParkingEvent.value?.hotspotVisible ? selectedParkingEvent.value.hotspotId : dateHotspotId.value)
  : selectedId.value
 return mapGroups.value.some(g=>g.id===id)?id:''
})
function switchView(mode){
 viewMode.value=mode
 if(mode==='date'&&!selectedDay.value)selectedDate.value=(dateRows.value.find(d=>d.count>0)||dateRows.value[0])?.day || ''
 if(mode==='hotspot'&&!selected.value)selectedId.value=groups.value[0]?.id || ''
}
function openDate(day){selectedDate.value=day;viewMode.value='date'}
function clearMapSelection(){
 highlightedEvent.value=-1
 if(viewMode.value==='date') dateHotspotId.value=''
 else selectedId.value=''
}
function selectMapHotspot(id){
 if(mapSelectedId.value===id){
  clearMapSelection()
  return
 }
 highlightedEvent.value=-1
 if(viewMode.value==='date') dateHotspotId.value=id
 else openHotspot(id)
}
function selectListHotspot(id){
 openHotspot(id)
 parkingMap.value?.focusHotspot(id)
}
function openHotspot(id){if(groups.value.some(g=>g.id===id)){selectedId.value=id;viewMode.value='hotspot'}}
const terminal=computed(()=>task.value && !['QUEUED','RUNNING'].includes(task.value.status))
const filteredCompanies=computed(()=>companies.value.filter(c=>c.depName?.includes(companyKeyword.value)||String(c.id)===unitId.value))
const dateValid=computed(()=>form.startDate && form.endDate && form.endDate>=form.startDate && form.endDate<=today && (Date.parse(form.endDate)-Date.parse(form.startDate))/86400000<62)
const suspended=ref(null)
function invalidate(){
 if(result.value && ownership.value?.dirty) suspended.value=snapshot()
 baseline.value=null;resetExclusions();task.value=null; selectedId.value='';selectedDate.value=''; error.value='' }
function clearCompany(){ clearMatch();invalidate();resetDailyTime();version++;unitId.value='';sourceChoice.value='';jobs.value=[];vehicles.value=[];selectedCars.value=[];planPoints.value=[];loading.value=false }
async function companyChanged(){
 clearMatch()
 resetDailyTime()
 invalidate();const run=++version;sourceChoice.value='';jobs.value=[];vehicles.value=[];selectedCars.value=[];planPoints.value=[]
 if(!unitId.value)return
 loading.value=true
 try{const rows=await props.api('/api/companies/'+unitId.value+'/routes?dataType=1');if(run===version)jobs.value=rows || []}
 catch(e){if(run===version)error.value=e.message}finally{if(run===version)loading.value=false}
}
async function loadVehicles(){
 if(loading.value && !sourceChoice.value && !jobs.value.length)return
 const run=++version;invalidate();vehicles.value=[];selectedCars.value=[];planPoints.value=[];planWarning.value=''
 if((!routeId.value && !companyOnly.value) || !dateValid.value){loading.value=false;return}
 loading.value=true
 try{
  const query=new URLSearchParams({unitId:unitId.value,routeId:routeId.value,startDate:form.startDate,endDate:form.endDate})
  const [cars,points]=await Promise.allSettled([props.api((companyOnly.value?'/api/parking-analysis/vehicles?':'/api/flow-analysis/vehicles?')+query),companyOnly.value?[]:props.api('/api/routes/'+routeId.value+'/plan-points')])
  if(run!==version)return
  if(cars.status==='rejected')throw cars.reason
  vehicles.value=cars.value || [];selectedCars.value=companyOnly.value?[]:vehicles.value.map(v=>v.carCode)
  if(points.status==='fulfilled')planPoints.value=points.value || []
  else planWarning.value='岗位规划点未能加载：'+points.reason.message
 }catch(e){if(run===version)error.value=e.message}finally{if(run===version)loading.value=false}
}
const sleep=()=>new Promise(resolve=>{resolveWait=resolve;timer=setTimeout(()=>{resolveWait=null;resolve()},800)})
async function start(){
 if(!!form.dailyStart!==!!form.dailyEnd || (form.dailyStart && form.dailyStart===form.dailyEnd)){error.value='每日起止时间须同时填写且不能相同';return}
 if(ownership.value?.dirty && !confirm('存在未保存调整。同车同期会按事件匹配，换车或换日期将开始新方案，是否继续？'))return
 resetExclusions();error.value='';task.value=null;viewMode.value='hotspot';selectedId.value='';selectedDate.value='';showExcluded.value=false;busy.value=true
 try{
  const library=matchMode.value?await props.api('/api/work-libraries/'+libraryId.value):null
  if(disposed)return
  const request={unitId:unitId.value,routeId:routeId.value,carCodes:[...selectedCars.value],...form,matchFirst:!!library}
  let state=await props.api('/api/parking-analysis/tasks',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request)})
  if(!state.result)task.value=state
  while(!disposed && ['QUEUED','RUNNING'].includes(state.status)){
   await sleep();if(disposed)break
   state=await props.api('/api/parking-analysis/tasks/'+state.taskId);if(!state.result)task.value=state
  }
  if(disposed)return
  baseline.value=state.result
  if(library && state.result){
   task.value={status:'RUNNING',message:'正在匹配作业点位库'}
   state={...state,result:await matchWorkLibrary(state.result,library,[],[],props.api)}
  }
  if(!disposed){task.value=state;if(state.result)suspended.value=null;selectedId.value=groups.value[0]?.id || '';selectedDate.value=(dateRows.value.find(d=>d.count>0)||dateRows.value[0])?.day || ''}
 }catch(e){if(!disposed){task.value=null;error.value=e.message}}finally{busy.value=false}
}
async function cancel(){if(!task.value?.taskId)return;try{task.value=await props.api('/api/parking-analysis/tasks/'+task.value.taskId+'/cancel',{method:'POST'})}catch(e){error.value=e.message}}
function download(){ const blob=new Blob([JSON.stringify(result.value,null,2)],{type:'application/json'}), url=URL.createObjectURL(blob), link=document.createElement('a');link.href=url;link.download='停车点位分析-'+result.value.parameters.startDate+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000) }
watch(selectedId,()=>{hotspotExclusionDay.value=''})
watch(selectedDate,()=>{dateHotspotId.value=''})
watch([viewMode,selectedId,selectedDate,showExcluded],()=>{
 highlightedEvent.value=-1
 if(viewMode.value==='date' && !selectedDay.value) switchView('date')
})
const n=v=>Number(v||0).toFixed(1)
const time=v=>new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(new Date(v))
onMounted(async()=>{try{companies.value=await props.api('/api/companies')}catch(e){error.value=e.message}})
onBeforeUnmount(()=>{disposed=true;version++;clearTimeout(timer);resolveWait?.();if(busy.value && task.value?.taskId)props.api('/api/parking-analysis/tasks/'+task.value.taskId+'/cancel',{method:'POST'}).catch(()=>{})})
</script>
<style scoped>
.parking-exclusions,.parking-exclusion-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:13px}.parking-exclusions{padding:10px;background:#fff7ed;border-radius:8px}.parking-exclusions p{margin:0;color:#b45309}.parking-exclusion-actions{margin-top:12px}.parking-exclusion-actions select{margin-left:5px}.parking-view-bar{display:flex;align-items:center;gap:16px;flex-wrap:wrap}.parking-view-bar>span{color:#64748b;font-size:13px}.parking-view-switch{display:flex;border:1px solid #cbd5e1;border-radius:8px;padding:3px;background:white;gap:3px}.parking-view-switch button{border:0;background:transparent}.parking-view-switch button.active{background:#1565c0;color:white}.parking-day-links{display:flex;flex-wrap:wrap;gap:5px;align-items:center;color:#64748b;font-size:12px;margin-top:12px}.parking-analysis .parking-day-links button,.parking-analysis .parking-hotspot-link{border:0;background:transparent;color:#1565c0;padding:2px 5px;font-size:12px}.parking-day-links button:hover,.parking-hotspot-link:hover{text-decoration:underline}.parking-event-notice{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-top:14px;padding:10px 12px;border:1px solid #c4b5fd;border-radius:6px;background:#f5f3ff;color:#6d28d9;font-size:13px}.parking-event-notice span{flex:1}.parking-detail tbody tr{cursor:pointer}.parking-detail tbody tr:hover{background:#f8fafc}.parking-detail tbody tr:focus-visible{outline:2px solid #7c3aed;outline-offset:-2px}.parking-event-selected{background:#fff7ed;box-shadow:inset 4px 0 #f59e0b}.parking-analysis button{padding:7px 12px;border-radius:6px;font-size:13px}.parking-buttons>button:first-child{background:#1565c0;border-color:#1565c0;color:white}.parking-analysis button.danger{background:#b91c1c;color:white}.parking-time-filter{display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:16px;color:#475569;font-size:13px}.parking-time-filter input{height:34px;border:1px solid #cbd5e1;border-radius:6px;padding:4px 8px}.parking-time-filter small{color:#64748b}.parking-analysis{display:grid;gap:16px;padding-bottom:360px}.parking-filter,.parking-progress,.parking-hotspots,.parking-detail,.parking-empty{padding:20px}.parking-heading{display:flex;align-items:center;justify-content:space-between;gap:16px}.parking-heading h2,.parking-heading h3{margin:0 0 6px}.parking-heading p{margin:0;color:#64748b;font-size:13px}.parking-buttons{display:flex;gap:8px;flex-wrap:wrap}.parking-fields{display:grid;grid-template-columns:1.4fr 1.4fr 1fr 1fr;gap:14px;margin-top:20px}.parking-fields label{display:grid;gap:7px;font-size:13px;color:#475569}.parking-fields input,.parking-fields select{width:100%;height:36px;border:1px solid #cbd5e1;border-radius:6px;padding:0 9px;background:white;box-sizing:border-box}.parking-parameters{grid-template-columns:repeat(4,minmax(90px,1fr)) 1.3fr 1.5fr}.parking-vehicles{background:#f7fafc;border:1px solid #e2e8f0;border-radius:8px;padding:12px;margin-top:16px}.parking-vehicles>div{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin-bottom:8px}.parking-vehicles span,.parking-vehicles small{color:#64748b;font-size:12px}.parking-vehicles>label{display:inline-flex;align-items:center;gap:8px;margin:6px 20px 4px 0}.parking-vehicles input,.parking-list-head input{width:auto;height:auto}.parking-vehicles p{font-size:13px;color:#64748b}.parking-note{font-size:12px;color:#64748b;line-height:1.7;margin:12px 0 0}.parking-error{color:#b45309;background:#fff7ed;padding:10px;border-radius:6px;font-size:13px}.parking-progress>div{display:flex;justify-content:space-between}.parking-progress progress{width:100%;height:12px;margin-top:12px;accent-color:#2563eb}.parking-summary{display:grid;grid-template-columns:repeat(4,1fr);gap:14px}.parking-summary article{padding:18px;background:#fff;border:1px solid #dce5ef;border-radius:9px;display:grid;gap:10px}.parking-summary span{font-size:13px;color:#64748b}.parking-summary strong{font-size:28px;color:#164e85}.parking-results{display:grid;grid-template-columns:minmax(0,1.6fr) minmax(380px,1fr);gap:16px}.parking-hotspots{min-width:0}.parking-list-head{display:flex;gap:12px;align-items:center;flex-wrap:wrap}.parking-list-head h3{margin:0 0 8px}.parking-list-head label{font-size:12px}.parking-table-scroll{overflow:auto;max-height:450px;margin-top:12px}.parking-analysis table{width:100%;border-collapse:collapse;font-size:13px;white-space:nowrap}.parking-analysis th{position:sticky;top:0;background:#f1f5f9;z-index:1}.parking-analysis th,.parking-analysis td{text-align:left;padding:11px 10px;border-bottom:1px solid #e2e8f0}.parking-hotspots tbody tr{cursor:pointer}.parking-hotspots tbody tr:hover,.parking-hotspots tr.selected{background:#eff6ff;color:#1d4ed8}.parking-empty{padding:65px 24px;text-align:center;color:#64748b}.parking-empty h3{color:#334155}@media(max-width:1100px){.parking-fields,.parking-parameters{grid-template-columns:repeat(3,1fr)}.parking-results{grid-template-columns:1fr}}@media(max-width:700px){.parking-heading{align-items:start;flex-direction:column}.parking-fields,.parking-parameters,.parking-summary{grid-template-columns:repeat(2,minmax(0,1fr))}}
</style>
