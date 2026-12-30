<template>
 <section class="trip-plan">
  <header>
   <div><h3>未来规划 · {{work.params.carCodes.join('、')}}</h3>
    <p>固定分趟可把周期点排进主线，出车当天跳过不用收的点。未来 30 天共用一套方案，最多两种走法。</p>
   </div>
   <button v-if="running" @click="stop">停止计算</button>
   <button v-else class="primary" @click="generate" :disabled="!!preview.error||checking||testing">{{options.road?'生成推荐路线':'直线试排'}}</button>
  </header>
  <div class="tools" v-if="work.libraryId">
   <button :disabled="checking||running" @click="checkWindows">{{checking?'正在核对…':'核对点位库时间窗'}}</button>
   <span v-if="notice" class="warn">{{notice}}</span>
   <template v-if="changes.length">
    <strong class="warn">{{changes.length}} 个位置的时间窗有更新，当前方案仍按旧值显示。</strong>
    <button class="primary" :disabled="checking||running" @click="syncWindows">应用最新时间窗（{{chosen.length}}）</button>
    <div class="changes">
     <label v-for="c in changes" :key="c.local.key"><input v-model="chosen" type="checkbox" :value="c.local.key">
      {{c.local.name}}　{{c.from}} → {{c.to}}</label>
    </div>
    <small>仅替换勾选位置在本方案中的时间设置，其他手动调整不变。应用后请重新计算。</small>
   </template>
  </div>
  <fieldset :disabled="running||testing||checking">
   <label>首日<input type="date" v-model="options.start"></label>
   <label>发车<input type="time" v-model="options.departure"></label>
   <label>出发与收车<select v-model="options.base"><option value="">请选择车队</option><option v-for="r in bases" :value="r.key" :key="r.key">{{r.name}}</option></select></label>
   <label>每趟卸料<select v-model="options.dump"><option value="">请选择卸料点</option><option v-for="r in dumps" :value="r.key" :key="r.key">{{r.name}}</option></select></label>
   <label>距离依据<select v-model="options.road"><option :value="false">直线试排</option><option :value="true">百度道路</option></select></label>
   <label v-if="!options.road">试排速度 km/h<input type="number" min="1" v-model.number="options.speed"></label>
   <label>至少出现（天）<input type="number" min="1" v-model.number="options.minDays"></label>
   <label>优化参考到访率（%）<input type="number" min="1" max="100" v-model.number="options.threshold"></label>
   <label>分趟方式<select v-model="options.free"><option :value="false">固定分趟</option><option :value="true">自由分趟</option></select></label>
   <label v-if="!options.free">周期点顺序<select :value="options.periodicMode||'auto'" @change="options.periodicMode=$event.target.value">
    <option value="auto">自动推荐</option><option value="fixed">固定顺序</option><option value="dynamic">逐日插入</option>
   </select></label>
   <label v-if="!options.free&&(options.periodicMode||'auto')==='auto'">允许多走（%）<input type="number" min="0" max="100" step="0.1" :value="options.extraPercent??1" @input="options.extraPercent=$event.target.value===''?'':Number($event.target.value)"></label>
   <label class="check"><input type="checkbox" v-model="options.branches">自动寻找分支</label>
   <label class="check"><input type="checkbox" v-model="options.limit">校验估算载重</label>
   <template v-if="options.limit">
    <label>核定载重（吨）<input type="number" min="0.1" step="0.1" v-model.number="options.tons"></label>
    <label>每吨折合桶容（L）<input type="number" min="1" v-model.number="options.litersPerTon"></label>
   </template>
  </fieldset>
  <p v-if="options.free">周期点逐日插入，允许在已有趟次间移动任务，保留指定趟次和卸料次数。{{options.limit?'':'未校验载重，执行前需核实各趟是否装得下。'}}</p>
  <p v-if="options.limit">按桶容量与填写的换算值估算每趟重量。仅在桶数及换算值可靠时使用。</p>
  <details class="preview" v-if="taskDay">
   <summary>出车前添加临时任务 · 已选 {{extraCount}} 次</summary>
   <fieldset :disabled="running||testing||checking">
    <label>执行日<select v-model="extraDate"><option value="">首日</option><option v-for="d in calendar" :key="d.day">{{d.day}}</option></select></label>
    <input placeholder="搜索收运位置" v-model="search">
    <span>已排入当天的任务不重复添加。仅调整本方案，改动后重新生成。</span>
    <div class="notes extras">
     <label class="check" v-for="r in available" :key="r.key"><input type="checkbox" :checked="options.extra[r.key]?.includes(extraDay)" @change="toggleExtra(r.key,$event.target.checked)">{{r.name}} · {{r.active}} 天</label>
    </div>
   </fieldset>
  </details>
  <details v-if="!actual&&options.start&&options.minDays>0" class="preview">
   <summary>核对未来 30 天任务</summary>
   <div class="days">
    <button v-for="d in calendar" :key="d.day" :class="{active:d===taskDay}" @click="date=d.day">
     {{d.day.slice(5)}} 周{{weekNames[d.week]}} · {{d.count}} 次
    </button>
   </div>
   <template v-if="taskDay">
    <p>{{taskDay.day}} · {{taskDay.tasks.length}} 个位置 · {{taskDay.count}} 次 · 桶容量合计 {{Math.round(taskDay.volume).toLocaleString()}} L · 作业约 {{Math.round(taskDay.minutes)}} 分钟（不含行驶）{{taskDay.missing?' · 部分资料缺失，仅合计已知值':''}}</p>
    <div class="notes"><span v-for="t in taskDay.tasks" :key="t.key">{{t.name}} × {{t.count}}</span></div>
   </template>
  </details>
  <p v-if="preview.error" class="warn">{{preview.error}}</p>
  <template v-else>
   <p>每日 {{draft.slots.filter(s=>displayKind(s)==="主线").length}} 站 · 周期 {{draft.slots.filter(s=>displayKind(s)==="周期").length}} 站 · 按需 {{draft.slots.filter(s=>s.kind==="按需").length}} 站 · {{draft.slots.filter(s=>!s.confirmed).length}} 个使用建议频次。按访问位置计数，重复收运分别计站。按规划频次分层，到访率仅供优化参考。</p>
   <details class="preview">
    <summary>查看主线、周期和按需位置</summary>
    <div class="classes">
     <div v-for="g in categories" :key="g.name">
      <b>{{g.name}} · {{g.items.length}} 个位置</b>
      <p>{{g.note}}</p>
      <div v-for="r in g.items" :key="r.key">{{r.name}} <small>{{r.info}}</small></div>
     </div>
    </div>
   </details>
   <details v-if="draft.excluded.length||draft.warnings.length"><summary>未排入 {{draft.excluded.length}} 个位置 · {{draft.warnings.length}} 项提示</summary>
    <div class="notes"><span v-for="x in [...draft.excluded,...draft.warnings]" :key="x">{{x}}</span></div>
   </details>
   <p v-if="options.road" class="warn">最多 {{pairCount}} 个有向点对。新道路和折线存入数据库，旧浏览器缓存仍可复用，缺少的折线按查看日期补算。缺少道路结果时停止计算。</p>
   <p v-else>直线距离仅用于试排。道路里程和道路耗时请切换到百度道路。</p>
  </template>
  <button v-if="(running||testing)&&roadState&&['running','paused'].includes(roadState.state)" @click="pauseRoads">{{roadState.state==='paused'?'继续道路任务':'暂停道路任务'}}</button>
  <p v-if="running" role="status">{{progress}}</p>
  <p v-if="error" class="warn" role="alert">{{error}}</p>
  <p v-if="saved&&!plan" class="warn">作业数据或参数已变更，请重新计算。上次结果仍随原方案保留。</p>
  <template v-if="plan&&!actual">
   <section v-if="plan.comparison" class="guide">
    <header><strong>30 天周期点顺序 · {{plan.comparison.mode==='auto'?'推荐':'已选'}}{{plan.stable?'固定顺序':'逐日插入'}}</strong>
     <span>两种排法有 {{plan.comparison.changed}} 天顺序不同</span></header>
    <div style="overflow:auto">
     <table><thead><tr><th>排法</th><th>全程里程</th><th>等待</th><th>约束冲突</th><th>前后互换的点对</th></tr></thead>
      <tbody><tr v-for="k in ['fixed','dynamic']" :key="k" :class="{chosen:(k==='fixed')===!!plan.stable}">
       <td>{{k==='fixed'?'固定顺序':'逐日插入'}}</td><td>{{(plan.comparison[k].distance/1000).toFixed(3)}} km</td>
       <td>{{Math.round(plan.comparison[k].wait/60)}} 分</td><td>{{plan.comparison[k].issues}} 次</td><td>{{plan.comparison[k].reversed}} 对</td>
      </tr></tbody>
     </table>
    </div>
    <p><template v-if="Math.abs(plan.comparison.additional)<0.5">两种排法里程相同。</template><template v-else>固定比逐日插入{{plan.comparison.additional>0?'多走':'少走'}} {{(Math.abs(plan.comparison.additional)/1000).toFixed(3)}} km。</template>
     <template v-if="plan.comparison.mode==='auto'">{{plan.comparison.conflict?'固定后部分日期新增约束冲突。':plan.comparison.tooFar?'增幅超过 '+plan.comparison.limit+'% 的上限。':'增幅在 '+plan.comparison.limit+'% 以内，各日均未增加冲突。'}}</template>
    </p>
    <small>同一趟、同一走法内，两个站共同出车时出现过相反顺序，就计为一对。按需点不计入。两种排法使用相同的未来任务。</small>
   </section>
   <p v-else-if="plan.version===3&&!options.free">已保存的旧方案可继续查看，重新规划可比较两种周期点排法。</p>
   <section v-if="plan.version===3" class="guide">
    <header><strong>司机走法 · {{!mainCount&&!plan.stable?'按日动态安排':plan.branch?'2 种':'1 种'}} · {{options.free?'可跨趟调度':'固定分趟'}}</strong>
     <button v-if="mainCount||plan.stable" @click="guideCsv" :disabled="!!plan.optimized.issues">导出司机路线说明</button>
    </header>
    <p v-if="plan.branch">第 {{plan.branch.trip}} 趟{{plan.branch.inverted?"不收":"收"}}「{{plan.branch.name}}」时走 B，其他日期走 A。预计 {{plan.branch.count}} 天走 B。</p>
    <p v-else>{{options.branches?'未找到值得单独保留的分支。':'已关闭分支筛选。'}}{{!mainCount&&!plan.stable?'缺少稳定的高频点，按当天任务动态排路。':'沿用同一主线，按当天任务增减站点。'}}</p>
    <div v-for="g in guides" :key="g.trip" class="guideRow">
     <b>第 {{g.trip}} 趟</b>
     <div><div><b v-if="g.b">A · </b>{{g.a}}</div><div v-if="g.b" class="alternate"><b>B · </b>{{g.b}}</div></div>
    </div>
    <small>{{plan.stable?'主线和周期点按表中顺序走，当天不收的站跳过，按需点另行插入。':'仅列主线先后，缺席点跳过，周期点和按需点逐日插入。'}}{{options.free?'自由分趟可改变各趟任务。':''}}出车前请按日期查看实际执行顺序。分支要求历史和未来两组各至少 5 天，切换日平均少走至少 100 米且综合成本下降。</small>
   </section>
   <p v-if="plan.version!==3" class="warn">当前为已保存的旧版结果，重新生成后使用主线与分支规划。</p>
   <div class="metrics">
    <div>{{period}}预计里程 · {{options.road?'百度道路':'直线试排'}}<b>{{km(day?.meters??result.distance)}} km</b></div>
    <div>{{period}}预计等待<b>{{waiting(day,result)}} 分钟</b></div>
    <div>{{period}}约束冲突<b>{{day?.problems??result.issues}} 次</b></div>
   </div>
   <p>按推荐路线和计划任务估算，未计入加油、清洗等临时停靠。{{options.limit?"已按桶容估算载重。":"未校验载重。"}}节省里程请查看历史回测。</p>
   <p v-if="plan.optimized.issues" class="warn">仍有冲突，仅供复核。选择标有 ⚠ 的日期查看原因。</p>
  </template>
  <div class="tools">
   <button v-if="plan&&actual" @click="actual=false">返回推荐路线</button>
   <template v-if="plan&&!actual">
    <button v-if="day" @click="download(true)" :disabled="!!day.problems">导出当天执行单</button>
    <button @click="download(false)">导出 30 天顺序 CSV</button>
    <small>点击页面上方“保存作业方案”可保留本次结果。</small>
   </template>
  </div>
  <button class="replay" :class="{active:actual}" @click="actual=!actual" :aria-expanded="actual">
   {{actual?'收起历史回测':'历史回测'}} · 司机原顺序 / 逐日优化 / 推荐路线
  </button>
  <template v-if="actual">
   <div class="tools">
    <select v-if="work.params.carCodes.length>1" v-model="historyCar" aria-label="历史车辆">
     <option v-for="c in work.params.carCodes" :key="c">{{c}}</option>
    </select>
    <strong>推荐路线回测 · {{work.params.startDate}} 至 {{work.params.endDate}}</strong>
    <button v-if="testing" @click="cancelTest">停止回测</button>
    <button v-else class="primary" :disabled="running||!plan||!options.road" @click="runTest">{{report?'重新回测':'计算历史里程'}}</button>
    <span v-if="!plan||!options.road">先用百度道路生成路线，再用历史任务回测。</span>
    <span role="status">{{testMessage}}</span>
   </div>
   <template v-if="report">
    <WorkMileageCompare :api="api" :params="work.params" :reviews="reviews" @repair="emit('repair',$event)" :busy="running||testing" :data="totals" :day="record?.day" :excluded="missing" @select="historyDate=$event"/>
    <template v-if="plan.version===3&&totals.roadDays">
     <div class="metrics">
      <div>司机顺序<b>{{distance(totals.actual)}}</b></div>
      <div>逐日优化<b>{{distance(dailyTotal)}}</b></div>
      <div>推荐路线<b>{{distance(totals.optimized)}}</b></div>
      <div>推荐对比逐日优化<b>{{mileageChange(dailyTotal,totals.optimized)}}</b></div>
     </div>
     <p>同日百度道路对比 · {{totals.unmatched}} 次计划外收运已按当天任务插入。<span v-if="conflicts" class="warn">{{conflicts}} 天存在约束冲突，里程仅供复核。</span></p>
     <p v-if="conflicts&&clean.length">两套方案均无冲突的 {{clean.length}} 天 · 司机 {{cleanKm('actual')}} · 逐日优化 {{cleanKm('daily')}} · 推荐路线 {{cleanKm('optimized')}}</p>
    </template>
    <p v-else-if="totals.roadDays">{{totals.unmatched||0}} 次收运未匹配同趟模板，保留原位。</p>
    <details><summary>查看回测口径{{totals.notes.length?'及里程说明（'+totals.notes.length+' 天）':''}}</summary>
     <p>{{circuitRule}}{{gpsRule}}道路按库内坐标计算，两组对比均要求 GPS 和道路里程同时有效。对比 GPS 的差额还包含实际选路、定位及补算差异。</p>
     <p v-if="plan.version===3">逐日优化固定历史分趟。推荐路线保留实际任务、场站和辅助停靠，按所选分趟方式回放。{{options.free?"两者差距包含跨趟调整。":""}}同一批历史数据参与主线提炼，回测仅供参考。保存作业方案可保留回测。</p>
     <p v-else>旧版回测固定原有分趟和计划外点位，仅比较里程。</p>
     <div v-for="n in totals.notes" :key="n.day">{{n.day}} {{n.note}} {{n.roadNote}}</div>
    </details>
   </template>
   <div class="days">
    <button v-if="report" :class="{active:!record}" @click="historyDate='all'">全周期</button>
    <button v-for="d in visibleHistory" :key="d.day" :class="{active:d===record}" :disabled="!!d.status"
     :title="d.status||d.day+' · '+d.items.length+' 次访问'" @click="historyDate=d.day">{{d.day.slice(5)}}</button>
   </div>
   <template v-if="report&&!record">
    <p>按百度道路比较，优化后少走 {{totals.shorter}} 天，多走 {{totals.longer}} 天。点击日期查看当天路线。单位为公里。</p>
    <div class="daily-compare">
     <table>
      <thead><tr><th>作业日</th><th>GPS 里程</th><th>司机顺序</th><th v-if="plan.version===3">逐日优化</th><th>推荐路线</th><th>对比司机顺序</th><th>对比 GPS</th><th>说明</th></tr></thead>
      <tbody><tr v-for="d in included" :key="d.day">
       <td><button @click="historyDate=d.day">{{d.day}}</button></td>
       <td><strong>{{kmCell(d.gps)}}</strong></td><td>{{kmCell(d.actual)}}</td>
       <td v-if="plan.version===3">{{kmCell(d.daily)}}</td><td>{{kmCell(d.optimized)}}</td>
       <td :class="{better:d.optimized<d.actual,warn:d.optimized>d.actual}">{{mileageChange(d.actual,d.optimized)}}</td>
       <td :class="{better:d.optimized<d.gps,warn:d.optimized>d.gps}">{{mileageChange(d.gps,d.optimized)}}</td>
       <td>{{[d.variant===2?"走法 B":"",d.dailyIssues?"逐日有冲突":"",d.issues?"推荐有冲突":"",d.note,d.roadNote].filter(Boolean).join(' · ')}}</td>
      </tr></tbody>
     </table>
    </div>
   </template>
   <p v-else-if="!record">没有有效作业日。</p>
   <p v-else-if="!record.items.length">{{record.day}} 没有已归属的停车记录。</p>
   <template v-else>
    <div class="daily">
     <strong>{{record.day}} · {{record.items.length}} 站（含补站） · {{route.count}} 次推断收运</strong>
     <span>{{route.hasDump?'按卸料记录分趟':'未识别到卸料，按全天展示'}} · 北京时间</span>
     <button @click="emit('open-day',record.day,historyCar,false)">查看当日明细与 GPS</button>
    </div>
    <details v-if="selectedReplay?.sequence" open>
     <summary>历史任务 · 推荐走法 {{selectedReplay.variant===2?'B':'A'}}</summary>
     <p>逐日优化　{{selectedReplay.dailyOrder.map(i=>record.items[i].name).join(' → ')}}</p>
     <p>推荐路线　{{[0,...selectedReplay.sequence].map(i=>record.items[i].name).join(' → ')}}</p>
     <p v-if="selectedReplay.reasons?.length" class="warn">{{selectedReplay.reasons.join("、")}}</p>
     <strong>下方为司机实际访问顺序</strong>
    </details>
    <article v-for="trip in route.trips" :key="trip.number">
     <header><strong>{{route.hasDump?'第 '+trip.number+' 趟':'全天'}}</strong><span>{{trip.count}} 次推断收运</span></header>
     <div class="path">
      <button v-for="v in trip.items" :key="v.id" :class="{aux:v.type!=='collect',focused:selected===v.id}"
       @click="selected=v.id;historyMap?.focusHotspot(v.id)">
       <b>{{v.id}}　{{v.name}}</b>
       <small>{{types[v.type]}} · <template v-if="v.synthetic">道路补站</template><template v-else>{{localTime(v.start)}}–{{localTime(v.end)}}</template></small>
      </button>
     </div>
    </article>
    <p v-if="!route.markers.length">部分停车缺少有效坐标，无法绘制完整顺序。</p>
    <template v-else>
     <label class="road-toggle" v-if="route.markers.length>1"><input type="checkbox" v-model="historyRoad">按实际顺序绘制百度推荐道路（缺少的路段将补算，非 GPS 轨迹）</label>
     <WorkRoadMap v-if="historyRoad&&route.markers.length>1" :key="historyCar+record.day" :api="api"
      :markers="route.markers" :stops="route.markers.slice(1)" label="实际顺序" :selected="selected" @select="selected=$event"/>
     <ParkingMap v-else sequence ref="historyMap" :groups="route.markers" :links="route.links" :selected="selected"
      @select="selected=$event" @clear-selection="selected=''"/>
    </template>
   </template>
  </template>
  <template v-else-if="plan">
   <div class="days">
    <button :class="{active:!day}" @click="date=''">{{plan.version===3?'全局总览':'主线概览'}}</button>
    <button v-for="d in result.days" :key="d.day" :class="{active:d.day===date,linkedDate:overviewFilters?.dates.includes(d.day)}" @click="date=d.day">{{d.day.slice(5)}}{{plan.branch?(d.variant===2?' B':' A'):''}}{{d.problems?' ⚠':''}}</button>
   </div>
   <p v-if="overviewFilters?.ids.length">绿色下划线表示所选点共同收运的日期（{{overviewFilters.dates.length}} 天），所有日期仍可查看。<button v-if="day" @click="date=''">返回联动总览</button></p>
   <div v-if="day" class="daily">
    <strong>{{day.day}} · {{day.stops.filter(x=>x.index<draft.slots.length).length}} 次收运</strong>
    <span v-if="day.stops.length">预计 {{clock(day.stops.at(-1).arrival)}} 回场</span>
    <span v-else>当天无收运任务</span>
   </div>
   <WorkOverview :filters="overviewFilters" @link="overviewFilters=$event" @date="date=$event" v-if="!day&&plan.version===3" :work="work" :stats="stats" :draft="draft" :plan="plan" :api="api"/>
   <p v-else>蓝色为每日点，绿色为周期或按需点。选择日期后按当日顺序编号（含卸料），显示预计开始作业时间。</p>
   <article v-for="(trip,index) in (day||plan.version!==3?trips:[])" :key="trip.number">
    <header><strong>第 {{trip.number}} 趟　{{index?draft.dump.name:draft.base.name}} → {{draft.dump.name}}</strong>
     <span>{{trip.enabled.length}} 个任务 <template v-if="day">· 桶容量合计 {{trip.liters.toLocaleString()}} L{{options.limit?" · 约 "+(trip.liters/options.litersPerTon).toFixed(2)+" 吨":""}}{{trip.missing?'（部分未配置）':''}}</template>{{day&&trip.end?' · '+clock(trip.end.arrival)+' 卸料':''}}</span>
    </header>
    <div class="path">
     <button v-for="item in trip.items" :key="item.s.id" :class="{extra:displayKind(item.s)!=='主线',off:!item.on,bad:item.stop?.alerts?.length,focused:day&&String(item.rank)===selected}"
      @click="focus(item)" :title="item.s.frequency+' · 历史到访 '+item.s.support+' 天'">
      <b>{{item.rank}}　{{item.s.name}}{{item.s.n>1?' · 第'+item.s.n+'次':''}}</b>
      <small>{{item.s.frequency}}{{item.stop?' · '+clock(item.stop.arrival):''}}{{item.stop?.waiting>0?' · 等待 '+Math.ceil(item.stop.waiting/60)+' 分':''}}</small>
      <small v-if="item.stop?.alerts?.length">{{item.stop.alerts.join('、')}}</small>
     </button>
    </div>
   </article>
   <p v-if="!day">选择日期查看插入后的完整执行路线、地图和各趟桶容。</p>
   <p>末趟卸料后返回 {{draft.base.name}}。</p>
   <WorkRoadMap v-if="day?.stops.length && options.road" :key="date+'-'+renderVersion"
    :markers="markers" :stops="day.stops" :api="api" :selected="selected" @select="selected=$event"
    label="推荐路线"/>
   <div v-else-if="day?.stops.length">
    <p>按当天访问顺序连线示意，线段不代表实际道路。{{selectedName}}</p>
    <ParkingMap sequence :groups="markers" :selected="selected" :links="links" @select="selected=$event" @clear-selection="selected=''"/>
   </div>
  </template>
 </section>
</template>
<script setup>
import {windowChanges,applyWindows} from '../workWindowSync.js'
import {computed,onBeforeUnmount,onMounted,ref,watch} from 'vue'
import ParkingMap from './ParkingMap.vue'
import WorkRoadMap from './WorkRoadMap.vue'
import WorkOverview from './WorkOverview.vue'
import {gpsReviews,reviewedRows} from '../workCircuit.js'
import WorkMileageCompare from './WorkMileageCompare.vue'
import {gpsRule,mileageChange,excludedMileage} from '../workGpsMileage.js'
import {backtest,pairedMileage} from '../workBacktest.js'
const renderVersion=ref(0)
import {displayKind} from '../workOverview.js'
import {weekNames} from '../workSchedule.js'
import {buildDraft,defaults,previewTasks} from '../workRouteDraft.js'
import {edgeCosts} from '../workRoadCosts.js'
import {settings,futureDraft,futurePairs} from '../workFuture.js'
import {futureReplay} from '../workFutureReplay.js'

const props=defineProps({work:Object,stats:Object,api:Function})
import {circuitDays,circuitRule} from '../workCircuit.js'
import {actualRoute} from '../workActualRoute.js'
import {types} from '../workAnalysis.js'
const emit=defineEmits(['repair','save-plan','open-day'])
const actual=ref(false),historyDate=ref(''),historyCar=ref(props.work.params.carCodes[0])
const historyMap=ref(),historyRoad=ref(false)
const history=computed(()=>circuitDays(props.work,props.stats,historyCar.value,options.value))
const record=computed(()=>historyDate.value==='all'&&report.value?null:history.value.find(d=>!d.status&&d.day===historyDate.value)
 ||history.value.find(d=>d.items.length)||history.value.find(d=>!d.status))
const route=computed(()=>actualRoute(record.value?.items||[]))
const localTime=t=>new Date(t).toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false})
const saved=computed(()=>props.work.tripPlan)
const options=ref({...defaults(props.work,props.stats),...settings,road:true,...saved.value?.options,extra:JSON.parse(JSON.stringify(saved.value?.options?.extra||{}))})
const bases=computed(()=>props.stats.rows.filter(r=>r.type==='base'))
const dumps=computed(()=>props.stats.rows.filter(r=>['station','disposal'].includes(r.type)))
const preview=computed(()=>{
 try{return {draft:futureDraft(props.work,props.stats,options.value)}}
 catch(e){return {error:e.message}}
})
const draft=computed(()=>preview.value.draft)
const pairCount=computed(()=>futurePairs(draft.value).length)
const mainCount=computed(()=>draft.value.slots.filter(s=>s.main).length)
const categories=computed(()=>{
 const groups=[
  {name:'每日主线',note:'按规划频次每天收运。',items:[]},
  {name:'周期插入',note:'有排期的其他位置，保留基准日和星期。',items:[]},
  {name:'按需安排',note:'缺少稳定排期或未达到天数门槛，可在上方添加。',items:[]}
 ]
 const first=new Map(draft.value.slots.filter(s=>s.n===1).map(s=>[s.key,s]))
 for(const row of props.stats.rows.filter(r=>r.type==='collect')){
  const s=first.get(row.key)
  const group=!s?2:displayKind(s)==='主线'?0:displayKind(s)==='周期'?1:2
  const label=s?.kind==='按需'?s.days.filter(Boolean).length+' 天已指定':s?.frequency||'未排入'
  groups[group].items.push({key:row.key,name:row.name,info:'到访 '+row.active+' 天 · '+label})
 }
 return groups
})
const signature=computed(()=>JSON.stringify(draft.value))
const plan=computed(()=>{
 const old=saved.value
 if(!old||!draft.value)return null
 if(old.signature===signature.value)return old.result
 if(old.result?.version===3)return null
 const legacy={...defaults(props.work,props.stats),...old.options}
 if(Object.keys(legacy).some(k=>legacy[k]!==options.value[k])||Object.keys(settings).some(k=>JSON.stringify(settings[k])!==JSON.stringify(options.value[k])))return null
 try{return old.signature===JSON.stringify(buildDraft(props.work,props.stats,legacy))?old.result:null}catch{return null}
})
const testKey=computed(()=>JSON.stringify([plan.value?.version===3?'branch-v3':'circuit-v1',historyCar.value,history.value.map(d=>[d.day,d.status,d.items.map(v=>[v.key,v.type,v.start,v.end,v.trip])]),
 props.stats.rows.map(r=>plan.value?.version===3?[r.key,r.longitude,r.latitude,r.volume,r.rules]:[r.key,r.longitude,r.latitude])]))
const rawReport=computed(()=>plan.value&&saved.value?.replay?.key===testKey.value?saved.value.replay.days:null)
const reviews=computed(()=>gpsReviews(rawReport.value||[],history.value,historyCar.value,props.work.gpsRepairs))
const report=computed(()=>rawReport.value&&reviewedRows(rawReport.value,reviews.value))
const missing=computed(()=>excludedMileage(report.value||[]))
const visibleHistory=computed(()=>history.value.filter(d=>!missing.value.has(d.day)))
const included=computed(()=>report.value?.filter(d=>!missing.value.has(d.day)))
const selectedReplay=computed(()=>included.value?.find(d=>d.day===record.value?.day))
const compared=computed(()=>record.value?[selectedReplay.value].filter(Boolean):included.value||[])
const dailyTotal=computed(()=>compared.value.reduce((n,d)=>n+d.daily,0))
const conflicts=computed(()=>compared.value.filter(d=>d.issues||d.dailyIssues).length)
const clean=computed(()=>compared.value.filter(d=>!d.issues&&!d.dailyIssues))
const cleanKm=k=>distance(clean.value.reduce((n,d)=>n+d[k],0))
const kmCell=m=>Number.isFinite(m)?(m/1000).toFixed(3):'—'
const totals=computed(()=>pairedMileage(report.value||[],record.value?.day))
const distance=m=>Number.isFinite(m)?kmCell(m)+' km':'—'
const testing=ref(false),testMessage=ref('')
let testRequest
function cancelTest(){
 testRequest?.abort()
 testRequest=null
 testing.value=false
 testMessage.value=''
}
watch([testKey,plan],cancelTest)
onBeforeUnmount(cancelTest)
async function runTest(){
 cancelTest()
 const request=testRequest=new AbortController()
 testing.value=true
 try{
  const days=plan.value.version===3?await futureReplay(history.value,props.work,historyCar.value,props.stats.rows,draft.value,plan.value,
   props.api,request.signal,msg=>{if(testRequest===request)testMessage.value=msg},j=>{if(testRequest===request)testMessage.value=roadStatus(j)}):await backtest(history.value,props.work.params,historyCar.value,props.stats.rows,draft.value,plan.value,
   props.api,request.signal,msg=>{if(testRequest===request)testMessage.value=msg},undefined,j=>{if(testRequest===request)testMessage.value=roadStatus(j)})
  if(testRequest!==request)return
  historyDate.value='all'
  emit('save-plan',{...saved.value,replay:{key:testKey.value,days}})
  testMessage.value=''
 }catch(e){if(testRequest===request)testMessage.value=e.message}
 finally{if(testRequest===request)testing.value=false}
}
const overviewFilters=ref(null)
watch(plan,()=>{overviewFilters.value=null})
const running=ref(false),progress=ref(''),error=ref(''),date=ref(''),selected=ref('')
const extraDate=ref(''),search=ref('')
const extraDay=computed(()=>extraDate.value||options.value.start)
const scheduled=computed(()=>previewTasks(props.stats.rows,options.value.start,options.value.minDays))
const available=computed(()=>props.stats.rows.filter(r=>r.type==='collect'&&r.name.includes(search.value)&&
 !scheduled.value.find(d=>d.day===extraDay.value)?.tasks.some(t=>t.key===r.key)))
const extraCount=computed(()=>calendar.value.reduce((n,d,i)=>n+d.count-scheduled.value[i].count,0))
function toggleExtra(key,on){
 const a=options.value.extra[key]||[]
 if(on)options.value.extra[key]=[...new Set([...a,extraDay.value])]
 else options.value.extra[key]=a.filter(x=>x!==extraDay.value)
}
watch(()=>options.value.start,()=>{extraDate.value=''})
const calendar=computed(()=>scheduled.value.map(d=>{
 const extra=props.stats.rows.filter(r=>r.type==='collect'&&options.value.extra[r.key]?.includes(d.day)&&!d.tasks.some(t=>t.key===r.key))
 return {...d,count:d.count+extra.length,tasks:[...d.tasks,...extra.map(r=>({key:r.key,name:r.name,count:1}))],
 volume:d.volume+extra.reduce((n,r)=>n+(r.volume||0),0),minutes:d.minutes+extra.reduce((n,r)=>n+(r.minutes??r.avgStop??0),0),
 missing:d.missing||extra.some(r=>!r.volume)}
}))
const taskDay=computed(()=>calendar.value.find(d=>d.day===date.value)||calendar.value[0])
const library=ref(null),checking=ref(false),notice=ref(''),chosen=ref([])
const changes=computed(()=>windowChanges(props.work,library.value))
let disposed=false
async function checkWindows(){
 if(!props.work.libraryId)return true
 checking.value=true;notice.value=''
 try{
  const data=await props.api('/api/work-libraries/'+props.work.libraryId)
  if(disposed||data.id!==props.work.libraryId)return false
  library.value=data
  chosen.value=changes.value.map(c=>c.local.key)
  return !changes.value.length
 }catch{
  notice.value='未能核对点位库，当前使用方案时间窗。'
  return false
 }finally{checking.value=false}
}
function syncWindows(){
 if(!chosen.value.length)return
 applyWindows(changes.value.filter(c=>chosen.value.includes(c.local.key)))
 chosen.value=[]
 notice.value='时间窗已应用，请重新计算并保存作业方案。'
}
onMounted(checkWindows)
const roadState=ref(null)
function roadStatus(job){
 roadState.value=job
 return '道路 '+job.total+' · 复用 '+job.reused+' · 新增 '+job.done+' · 失败 '+job.failed+' · 剩余 '+job.remaining
}
async function pauseRoads(){
 const task=roadState.value
 try{Object.assign(task,await props.api('/api/work-od/jobs/'+task.id+'?pause='+(task.state!=='paused'),{method:'PUT'}))}
 catch(e){error.value=e.message}
}
let controller,worker
function stop(){
 controller?.abort()
 worker?.terminate()
 worker=null
 controller=null
 running.value=false
}
onBeforeUnmount(()=>{disposed=true;stop()})
watch(signature,()=>{stop();date.value='';error.value=''})
async function generate(){
 if(!await checkWindows()){
  if(disposed||!window.confirm('尚未采用点位库的最新时间窗。确定仍按当前方案计算吗？'))return
 }
 if(disposed||!draft.value)return
 stop()
 const request=new AbortController()
 const input=signature.value
 const snapshot=JSON.parse(input)
 controller=request
 running.value=true;error.value='';progress.value='准备距离矩阵…'
 try{
  const matrix=await edgeCosts(futurePairs(snapshot),snapshot.options.road,snapshot.speed,props.api,request.signal,(n,total,online)=>{
   progress.value='道路点对 '+n+' / '+total+' · 本次补算 '+online
  },undefined,false,j=>{if(controller===request)progress.value=roadStatus(j)})
  if(controller!==request)return
  progress.value='正在优化各趟顺序，按 30 天任务比较总成本…'
  worker=new Worker(new URL('../workRouteWorker.js',import.meta.url),{type:'module'})
  worker.onmessage=({data})=>{
   if(controller!==request)return
   if(data.progress){progress.value=data.progress;return}
   if(data.error)error.value=data.error
   else if(signature.value===input){
    emit('save-plan',{signature:input,options:snapshot.options,result:data.result})
    renderVersion.value++;actual.value=false;date.value=''
   }
   stop()
  }
  worker.onerror=e=>{if(controller===request){error.value=e.message||'路线计算失败';stop()}}
  worker.postMessage({draft:snapshot,matrix})
 }catch(e){if(controller===request){error.value=e.message;stop()}}
}
const km=m=>(m/1000).toFixed(2)
const clock=t=>(t>=86400?'次日 ':'')+new Date(t*1000).toISOString().slice(11,16)
const period=computed(()=>day.value?'当日':'30 天')
const waiting=(d,total)=>Math.round((d?d.stops.reduce((n,x)=>n+(x.waiting||0),0):total.wait)/60)
const result=computed(()=>plan.value.optimized)
const day=computed(()=>result.value.days.find(d=>d.day===date.value))
const nodes=computed(()=>[...draft.value.slots,draft.value.base,draft.value.dump])
const trips=computed(()=>{
 const groups=new Map()
 const order=day.value?day.value.stops.filter(x=>x.index<draft.value.slots.length).map(x=>x.index):
  plan.value.order
 order.forEach((k,i)=>{
  const s=nodes.value[k],position=day.value?.stops.findIndex(x=>x.index===k)
  const stop=day.value?.stops[position]
  const trip=stop?.trip??s.trip
  if(!groups.has(trip))groups.set(trip,[])
  groups.get(trip).push({s,k,rank:day.value?(stop?position+1:'—'):i+1,on:!day.value||!!stop,stop})
 })
 return [...groups].map(([number,items])=>{
  const enabled=items.filter(t=>t.on)
  const end=day.value?.stops.find(x=>x.trip===number&&x.index===draft.value.slots.length+1)
  return {number,items,enabled,end,liters:enabled.reduce((sum,t)=>sum+(t.s.volume||0),0),missing:enabled.some(t=>!t.s.volume)}
 })
})
watch([date,actual,historyDate,historyCar],()=>{selected.value=''})
const markers=computed(()=>[draft.value.base,...day.value.stops.map(s=>nodes.value[s.index])].map((p,i)=>({
 ...p,title:p.name,id:String(i),color:p.daily===undefined?'#c65b06':(p.main??p.daily)?'#195fb8':'#008568'
})))
const links=computed(()=>markers.value.slice(1).map((g,i)=>({p:markers.value[i],g})))
const selectedName=computed(()=>markers.value.find(m=>m.id===selected.value)?.title)
function focus(item){
 if(!day.value)return
 const i=day.value.stops.findIndex(x=>x.index===item.k)
 selected.value=i<0?'':String(i+1)
}
const guides=computed(()=>{
 const slots=draft.value.slots
 return [...new Set(slots.map(s=>s.trip))].map(trip=>{
  const label=a=>a.map(id=>slots.find(s=>s.id===id)).filter(s=>s?.trip===trip)
   .map(s=>s.name+(s.n>1?' · 第'+s.n+'次':'')+(plan.value.stable&&!s.daily?'〔'+s.frequency+'〕':'')).join(' → ')||'按当天任务安排'
  return {trip,a:label(plan.value.stable?.a??plan.value.main),b:plan.value.branch?.trip===trip?label(plan.value.stable?.b??plan.value.alternate):''}
 })
})
function guideCsv(){
 const b=plan.value.branch
 const rows=[['车辆','趟次','走法','适用条件',plan.value.stable?'固定顺序（当天不收的站跳过，按需点见每日顺序）':'主线顺序（当天未安排的站跳过，插入点见每日顺序）','卸料站']]
 for(const g of guides.value){
  const line=(v,condition,path)=>rows.push([historyCar.value,g.trip,v,condition,path,draft.value.dump.name])
  line(g.b?'A':'共用',g.b?(b.inverted?'收':'不收')+b.name:'常规',g.a)
  if(g.b)line('B',(b.inverted?'不收':'收')+b.name,g.b)
 }
 saveCsv(rows,'司机走法')
}
function download(one){
 const rows=[['日期','口径','距离依据','趟次','当日顺序','位置','预计开始作业','累计公里','提示']]
 for(const d of one?[day.value]:result.value.days){
  const head=[d.day,d.variant===2?'推荐 B':'推荐 A',options.value.road?'百度道路':'直线试排']
  if(!d.stops.length){rows.push([...head,'','','无任务']);continue}
  rows.push([...head,1,0,draft.value.base.name,options.value.departure,0])
  d.stops.forEach((x,i)=>rows.push([...head,x.trip,i+1,nodes.value[x.index].name,clock(x.arrival),km(x.meters),x.alerts?.join('、')||'']))
 }
 saveCsv(rows,one?'执行单-'+day.value.day:'分趟顺序')
}
function saveCsv(rows,title){
 const quote=x=>'"'+String(x).replace(/^[=+@\-]/,"'$&").replaceAll('"','""')+'"'
 const csv=rows.map(row=>row.map(quote).join(',')).join('\r\n')
 const a=document.createElement('a')
 a.download=historyCar.value+'-'+title+'-'+options.value.start+'.csv'
 a.href=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}))
 a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
</script>
<style scoped>
.classes{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:12px;margin:10px 0}
.classes>div{background:#f6f9fd;max-height:260px;overflow:auto;border-radius:8px;padding:10px}
.classes>div>div{border-top:1px solid #dce7f5;padding:6px 0}
.classes small,.classes p{color:#466789}
.check{display:flex;gap:6px;align-items:center}
.extras{width:100%;max-height:180px;overflow:auto}
.guide{border:1px solid #c9deef;border-radius:10px;padding:12px 16px;background:#f7fbff}
.guide header{margin:0;font-size:15px}
.guideRow{display:grid;grid-template-columns:70px 1fr;line-height:1.9;padding:9px 0;border-top:1px solid #dfeaf4}
.alternate{color:#04745f}
.guide small{color:#506987;line-height:1.6}

.preview summary{color:#185ebc}
.preview .notes span{background:#edf4fc;padding:5px;border-radius:4px}
.changes{display:grid;gap:6px;max-height:160px;overflow:auto;width:100%}
.changes label{display:flex;align-items:center;gap:6px}
.daily-compare{overflow:auto;max-height:56vh;font-variant-numeric:tabular-nums}
.daily-compare table{width:100%;border-spacing:0;white-space:nowrap}
.daily-compare th,.daily-compare td{text-align:right;padding:6px 12px;border-bottom:1px solid #e0e9f2}
.daily-compare th{position:sticky;top:0;background:#edf4fc}
.daily-compare tr>:first-child,.daily-compare tr>:last-child{text-align:left}
.daily-compare tr:hover{background:#f3f7fc}
.daily-compare button{border:0;background:transparent;padding:3px 0}
.better{color:#00765f}
.trip-plan{color:#244466;font-size:13px}
header,fieldset,.days,.tools,.daily,.notes,.path{display:flex;flex-wrap:wrap;align-items:center;gap:8px;margin:12px 0}
header{justify-content:space-between}
fieldset{border:0;padding:0}
label{display:grid;gap:5px}
input,select,button{font:inherit;color:#1659a1;background:white;border:1px solid #cedbee;padding:7px;border-radius:6px}
input[type=number]{width:85px}
button,summary{cursor:pointer}
button:disabled{opacity:.5}
button.active,button.primary{color:white;background:#185ebc}
.metrics{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:10px;margin-top:12px}
.metrics div,article{padding:12px;border-radius:8px;background:#f3f7fc;margin-bottom:10px}
.metrics b{display:block;font-size:19px;margin-top:6px}
.path button{text-align:left;background:#e3efff}
.road-toggle{display:flex;align-items:center;margin:10px 0}.path button.aux{color:#994000;background:#fff2df;border-color:#f7ce9d}
.path button.extra{background:#e2f6ef;color:#08725e;border-color:#afe4cf}
.path button.off{background:#f9fafb;color:#98a2b0;border-color:#e1e5ec}
.path button.bad,.warn,summary{color:#b54708}
.path button.focused{outline:2px solid #2468d4}.path button.bad{border-color:#eb9a52}
small{display:block;margin-top:4px}
article header{margin-top:0}.path{margin-bottom:0}
.guide tr.chosen td{background:#e5f6ef;color:#006753;font-weight:600}
.days button.linkedDate{box-shadow:inset 0 -3px #099c80}
</style>
