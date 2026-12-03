<template>
  <section class="panel assigned-trip-planning">
    <div class="panel-head">
      <div><h2>趟次分组</h2><span class="muted">{{ context.savedPlan?.groupName || context.originRouteName }}</span></div>
      <button type="button" class="secondary" @click="$emit('close')">{{ context.savedPlan ? '返回方案库' : '返回岗位分配' }}</button>
    </div>
    <p v-if="error" class="warning" role="alert">{{ error }}</p>
    <p v-if="status" role="status">{{ status }}</p>
    <p v-if="routes.length && context.participation?.mode === 'SCHEME'" class="muted">当前方案沿用点位扩展中的「{{ context.participation.schemeName }}」。</p>
    <p v-if="routes.length && context.participation?.mode === 'DAY'" class="muted">当前方案来自第{{ context.participation.day }}天的参与点位。</p>

    <template v-if="!routes.length">
      <fieldset :disabled="busy">
        <legend>本次参与点位</legend>
        <div class="trip-actions">
          <label>选择方式
            <select v-model="scopeMode" @change="changeScopeMode">
              <option v-if="sourceContext.schemes?.length" value="SCHEME">沿用点位扩展方案</option>
              <option value="ALL">全部点位</option>
              <option value="DAY" :disabled="!sourceContext.frequencyDays?.length">按频次选择当天</option>
              <option value="CUSTOM">自定义点位</option>
            </select>
          </label>
          <label v-if="scopeMode === 'SCHEME'">点位方案
            <select v-model="scopeSchemeId" @change="applyScope">
              <option v-for="scheme in sourceContext.schemes" :key="scheme.id" :value="scheme.id">{{ scheme.name }} · {{ scheme.indices.length }}点<template v-if="scheme.applicableDays.length"> · 第{{ scheme.applicableDays.join('、') }}天</template></option>
            </select>
          </label>
          <label v-if="scopeMode === 'DAY'">排班日
            <select v-model.number="scopeDay" @change="applyScope">
              <option v-for="day in sourceContext.frequencyDays" :key="day.day" :value="day.day">第{{ day.day }}天 · {{ day.indices.length }}点</option>
            </select>
          </label>
          <span>岗位 {{ sourceContext.points.length }}点／本次参与 {{ context.points.length }}点／已安排 {{ assignedIndices.size }}点／待分配 {{ pendingCount }}点</span>
        </div>
        <p class="muted">按频次选择沿用岗位分配中当前点位分配方式计算的每天应收点。切换范围时，已排除的点会从各趟移除。</p>
        <p v-if="sourceContext.frequencyError" class="warning">{{ sourceContext.frequencyError }}</p>
        <template v-if="scopeMode === 'CUSTOM'">
          <div class="trip-actions">
            <input v-model.trim="scopeQuery" type="search" placeholder="搜索参与点位" aria-label="搜索参与点位" />
            <button type="button" class="secondary" @click="batchScope('ALL')">全选搜索结果</button>
            <button type="button" class="secondary" @click="batchScope('NONE')">清空搜索结果</button>
            <button type="button" class="secondary" @click="batchScope('INVERT')">反选搜索结果</button>
            <label>按频次批量选择
              <select v-model="frequencyBatch"><option value="">选择频次</option>
                <option v-for="group in frequencyGroups" :key="group.key" :value="group.key">{{ group.key.replace('/', '天/') }}次 · {{ group.count }}点</option>
              </select>
            </label>
            <button type="button" class="secondary" :disabled="!frequencyBatch" @click="batchFrequency(true)">勾选该频次</button>
            <button type="button" class="secondary" :disabled="!frequencyBatch" @click="batchFrequency(false)">排除该频次</button>
          </div>
          <ol class="point-list split-point-list assignment-point-list">
            <li v-for="{ point, index } in scopeVisiblePoints" :key="index">
              <label class="assignment-point-option">
                <input type="checkbox" :checked="customIndices.includes(index)" @change="toggleScope(index, $event.target.checked)" />
                <span>{{ pointName(point) }} <em class="assignment-frequency">频次 {{ point.frequencyLabel }}</em></span>
              </label>
            </li>
          </ol>
        </template>
      </fieldset>
      <p>先设置趟数与时间，按时间限制分组，再按地理位置分配剩余点，确认分组后生成路线。同一个点仍可手动安排到不同趟。</p>
      <div class="trip-actions">
        <label>趟数 <input v-model="tripCount" type="number" min="1" step="1" :disabled="busy" /></label>
        <button type="button" class="secondary" :disabled="busy" @click="setTripCount">设置趟数</button>
        <button type="button" class="secondary" :disabled="busy" @click="addTrip">增加一趟</button>
      </div>
      <p class="muted">逐趟填写点位分配时段后自动分配；该时段不限制生成后的车辆行程时间。受时间限制的点优先归入趟次顺序中最早可收的一趟，后续位置分组及装载调整也遵守此规则。时间分配后的点默认锁定本趟，直到手动取消。重新点击时间分配会校正未锁定受限点的归属并重新锁定；保留锁定点及重复收运点，无时间限制的点留待位置分组。趟次包含开始、不包含结束时刻；作业可恰好收完但不能在结束时刻开始。结束早于开始表示跨午夜。此处仅按时间段归属，不保证道路行驶后准时收运。</p>
      <button type="button" class="secondary" :disabled="busy" @click="autoAssign">按时间自动分配</button>
      <button type="button" class="secondary" :disabled="busy" @click="autoAssignLocation">按位置分配剩余点</button>
      <p class="muted">位置分组以各趟现有收运点为基础，按经纬度距离聚类；保留已有分组，遵守点位时间限制。空趟自动选择分散的种子点；缺坐标或无法匹配的点保留待分配。初始分组不计算道路里程，也不限制载重；可随后点击装载调整按钮。</p>
      <fieldset :disabled="busy">
        <legend>装载调整（点击按钮才执行）</legend>
        <div class="trip-actions">
          <label>调整偏好 <select v-model="balancePreference"><option value="GEO">地理集中优先</option><option value="LOAD">装载优先</option></select></label>
          <label>模式 <select v-model="balanceMode"><option value="FRONT">前趟优先满载</option><option value="AVERAGE">平均装载</option><option value="CUSTOM">自定义每趟目标</option></select></label>
          <label v-if="balanceMode !== 'CUSTOM'">目标装载率 <input v-model.number="targetRate" type="number" min="1" max="100" /> %</label>
          <span>额定载重 {{ formatWeight(context.capacityKg) }}</span>
          <button type="button" :disabled="trips.length < 2" @click="adjustLoads">按装载目标调整</button>
          <button type="button" class="secondary" :disabled="!balanceUndo" @click="undoBalance">撤销本次调整</button>
        </div>
        <p class="muted">先完成时间与位置分组，再点击调整。仅移动已分组且未锁定的点；检查时间与额定载重，地理集中优先时，仅允许邻近边界转移，限制覆盖范围扩张，达到目标上下 5% 后停止；装载优先保留原有调整方式。支持单点、相邻两点及点位交换。手动勾选及时间自动分配的点默认锁定，可在列表解锁。待分配点不参与。</p>
        <table v-if="balanceResult"><thead><tr><th>趟次</th><th>调整前</th><th>目标</th><th>调整后</th><th>距目标</th></tr></thead><tbody>
          <tr v-for="(weight, index) in balanceResult.loads" :key="index"><td>第{{ index + 1 }}趟</td><td>{{ formatKg(balanceResult.beforeLoads[index]) }}</td><td>{{ formatKg(balanceResult.targets[index]) }}</td><td>{{ formatKg(weight) }}</td><td>{{ formatKg(weight - balanceResult.targets[index]) }}</td></tr>
        </tbody></table>
        <p v-if="balanceResult">本次执行 {{ balanceResult.moves.length }} 步转移／交换。时间仅校验时段匹配，路线行驶与实际作业时间仍需生成后核对。</p>
        <details v-if="balanceResult?.moves.length"><summary>查看本次点位转移明细</summary><ol class="insertion-queue">
          <li v-for="(move, index) in balanceResult.moves" :key="index">第{{ move.from + 1 }}趟 → 第{{ move.to + 1 }}趟：{{ move.outgoing.map(i => pointName(context.points[i])).join('、') }}<template v-if="move.incoming.length">；交换回第{{ move.from + 1 }}趟：{{ move.incoming.map(i => pointName(context.points[i])).join('、') }}</template></li>
        </ol></details>
        <p v-for="warning in balanceResult?.warnings || []" :key="warning" class="warning">{{ warning }}</p>
      </fieldset>
      <ul v-if="allocationPending.length" class="insertion-queue">
        <li v-for="item in allocationPending" :key="item.index">{{ pointName(context.points[item.index]) }}：{{ item.reason }}</li>
      </ul>
      <TripGroupingPlot :key="context.points.map(point => point.facilityId).join(',')" :trips="trips" :points="context.points" :capacity-kg="context.capacityKg" :mode="balanceMode" :target-rate="targetRate" :moves="balanceResult?.moves || []" />
      <div class="route-display-toggle trip-tabs">
        <button v-for="(trip, index) in trips" :key="trip.id" type="button" :disabled="busy"
          :class="{ active: activeTrip === index }" @click="activeTrip = index">第{{ index + 1 }}趟 · {{ trip.timeBegin || '未设时间' }}—{{ trip.timeEnd || '未设时间' }} · {{ trip.indices.length }}点 · {{ formatKg(tripWeight(trip)) }}</button>
        <button type="button" :class="{ active: activeTrip === -1 }" :disabled="busy" @click="activeTrip = -1">待分配点 · {{ pendingCount }}点（已选{{ selectedRemaining.length }}点）</button>
      </div>

      <fieldset :disabled="busy">
        <template v-if="editedTrip">
          <div class="trip-actions">
            <label>起点 <select v-model="editedTrip.startKey"><option value="">选择起点</option><option v-for="anchor in context.anchors" :key="anchor.key" :value="anchor.key">{{ anchor.label }}</option></select></label>
            <label>终点 <select v-model="editedTrip.endKey"><option value="">选择终点</option><option v-for="anchor in context.anchors" :key="anchor.key" :value="anchor.key">{{ anchor.label }}</option></select></label>
            <label><input v-model="editedTrip.acceptsInsertions" type="checkbox" /> 接收待分配点</label>
            <button v-if="trips.length > 1" type="button" class="secondary" @click="removeTrip(activeTrip)">删除本趟</button>
          </div>
          <div class="trip-actions">
            <label v-if="balanceMode === 'CUSTOM'">目标重量 kg <input v-model.number="editedTrip.targetLoadKg" type="number" min="0" :max="context.capacityKg" /></label>
            <label>点位分配开始 <input v-model="editedTrip.timeBegin" type="time" /></label>
            <label>点位分配结束 <input v-model="editedTrip.timeEnd" type="time" /></label>
            <small class="muted">此时段仅用于点位落入本趟的分配判断，不是车辆发车、返场时间。生成路线从岗位分配的首趟发车时间起连续计算，不受此时段限制。</small>
          </div>
          <div class="trip-actions waypoint-entry">
            <strong>坐标途经点（BD-09）</strong>
            <input v-model.trim="waypointName" aria-label="途经点名称" placeholder="名称（可选）" />
            <input v-model.number="longitude" type="number" step="any" aria-label="经度" placeholder="经度" />
            <input v-model.number="latitude" type="number" step="any" aria-label="纬度" placeholder="纬度" />
            <button type="button" class="secondary" @click="addWaypoint">添加途经点</button>
          </div>
          <ol v-if="editedTrip.waypoints.length">
            <li v-for="(point, index) in editedTrip.waypoints" :key="point.facilityId">{{ point.facilityName }} · {{ point.longitude }}, {{ point.latitude }}
              <button type="button" class="secondary" @click="editedTrip.waypoints.splice(index, 1)">删除</button>
            </li>
          </ol>
        </template>
        <p v-else>这里显示本次参与范围内尚未归入任何趟的点。勾选希望保留到后续插入队列的点；时间和位置自动分组使用整个参与范围。</p>
        <div class="trip-actions">
          <input v-model.trim="query" type="search" placeholder="搜索点位" aria-label="搜索点位" />
          <button type="button" class="secondary" @click="selectVisible(true)">勾选当前列表</button>
          <button type="button" class="secondary" @click="selectVisible(false)">取消当前列表勾选</button>
        </div>
        <ol class="point-list split-point-list assignment-point-list">
          <li v-for="{ point, index } in visiblePoints" :key="index">
            <label class="assignment-point-option">
              <input type="checkbox" :checked="activeSelection.includes(index)" @change="togglePoint(index, $event.target.checked)" />
              <span>{{ pointName(point) }} <em class="assignment-frequency">频次 {{ point.frequencyLabel }}</em>
                <small>{{ pointRestrictionLabel(point) }} · {{ formatWeight(point.estimatedWeightKg) }}<template v-if="point.containerInfo"> · 桶 {{ point.containerInfo }}</template></small>
              </span>
            </label>
            <label v-if="editedTrip?.indices.includes(index)"><input type="checkbox" :checked="editedTrip.lockedIndices.includes(index)" @change="setPointLocked(index, $event.target.checked)" /> 锁定本趟</label>
          </li>
        </ol>
      </fieldset>
      <button type="button" :disabled="busy || !context.points.length" @click="generate">{{ busy ? '正在计算道路…' : '生成各趟路线' }}</button>
    </template>

    <template v-else>
      <div class="trip-actions">
        <button type="button" v-if="!context.savedPlan" class="secondary" :disabled="busy" @click="editConfiguration">返回配置</button>
        <button v-if="(context.savedPlan || context.resumedResult)" type="button" :disabled="busy || !queue.length" @click="insertNext">{{ busy ? '正在计算道路…' : '插入下一个点' }}</button>
        <button v-if="context.savedPlan" type="button" class="secondary" :disabled="busy || !history.length" @click="undo">回退一个点</button>
        <button type="button" class="secondary" :disabled="busy || Boolean(tripEditor) || nextRepairTrip < 0" @click="repairTimeWindows(nextRepairTrip)">{{ nextRepairTrip >= 0 ? `按时间窗修正第${nextRepairTrip + 1}趟` : '各趟无冲突或已确认' }}</button>
        <button v-if="repairing" type="button" class="secondary" @click="controller?.abort()">取消时间窗修正</button>
        <button v-if="context.returnToAssignment" type="button" :disabled="busy || Boolean(tripEditor)" @click="applyAndReturn">应用结果并返回</button>
        <button type="button" :disabled="busy" @click="save">保存到方案库</button>
      </div>
      <p class="muted">时间窗修正先尝试将相邻、准入限制相同的冲突点临时整组挪动，组内顺序保持不变；整组无效再逐点尝试，不建立大小点位关系。仅调整各趟内部点序，保留点位准入限制、趟次归属及固定途经点；锁定本趟的点仍可在本趟前后调序。点位准入仅校验到达时刻，离开时间不参与点位超窗判定；作业时长仍计入后续到达时间。逐趟修正并确认；前趟无冲突或已确认才开放下一趟。搜索只评估当前趟，确认后用本趟结束时间接算下一趟，不自动在点位等待，不保证一定有可行解。</p>
      <section v-if="timeRepair" class="time-repair-comparison">
        <h3>第{{ timeRepair.tripIndex + 1 }}趟时间窗点序修正对比</h3>
        <p>本趟开始 {{ timeRepair.beforeLegs[timeRepair.tripIndex].points[0].arrivalTime }}；修正前结束 {{ timeRepair.beforeLegs[timeRepair.tripIndex].points.at(-1).departureTime }} → 修正后结束 {{ timeRepair.afterLegs[timeRepair.tripIndex].points.at(-1).departureTime }}。确认后作为下一趟的开始时间。</p>
        <p v-if="!timeRepairFresh" class="warning">原路线已变化，本次对比已失效，请重新修正。</p>
        <table><thead><tr><th>指标</th><th>修正前</th><th>修正后</th></tr></thead><tbody>
          <tr><td>点位时间窗冲突</td><td>{{ timeRepair.before.conflicts }}</td><td>{{ timeRepair.after.conflicts }}</td></tr>
          <tr><td>本趟道路里程</td><td>{{ formatKm(timeRepair.before.distance) }}</td><td>{{ formatKm(timeRepair.after.distance) }}</td></tr>
        </tbody></table>
        <p>检查 {{ timeRepair.evaluations }} 个候选，采用 {{ timeRepair.accepted }} 轮改善（整组挪动 {{ timeRepair.blockMoves }} 次）。{{ timeRepair.limited ? '已达到搜索上限，当前结果不代表最优。' : '局部搜索已完成，当前结果不代表全局最优。' }}</p>
        <details v-if="timeRepair.moves?.some(move => move.count > 1)"><summary>查看临时整组挪动记录</summary><ol><li v-for="(move, index) in timeRepair.moves.filter(move => move.count > 1)" :key="index">第{{ move.tripIndex + 1 }}趟：{{ move.facilityNames.join('、') }}，从行程第{{ move.from + 1 }}位起挪到第{{ move.to + 1 }}位起（组内顺序不变）。</li></ol></details>
        <p v-if="timeRepair.after.conflicts" class="warning">仍有时间冲突，请核对；可调整分趟或出发时间后重算。</p>
        <details v-for="(leg, index) in timeRepair.afterLegs" v-show="index === timeRepair.tripIndex" :key="index" open>
          <summary>第{{ index + 1 }}趟 · 点位冲突 {{ timeRepair.beforeLegs[index].violationCount }} → {{ leg.violationCount }}</summary>
          <p>原顺序：{{ timeRepair.beforeLegs[index].points.map(pointName).join(' → ') }}</p>
          <p>修正后：{{ leg.points.map(pointName).join(' → ') }}</p>
          <div class="trip-point-details"><table><thead><tr><th>顺序</th><th>点位</th><th>原到达／离开</th><th>修正后到达／离开</th><th>准入限制</th><th>校验</th></tr></thead><tbody>
            <tr v-for="(point, position) in leg.points" :key="position"><td>{{ position + 1 }}</td><td>{{ pointName(point) }}</td>
              <td>{{ timeRepair.beforeLegs[index].points.find(p => String(p.facilityId) === String(point.facilityId) && p.role === point.role)?.arrivalTime }}／{{ timeRepair.beforeLegs[index].points.find(p => String(p.facilityId) === String(point.facilityId) && p.role === point.role)?.departureTime }}</td>
              <td>{{ point.arrivalTime }}／{{ point.departureTime }}</td><td>{{ point.role === 'MIDDLE' ? pointRestrictionLabel(point) : '场站／途经点' }}</td><td :class="{ warning: point.timeWindowViolation }">{{ point.timeWindowViolation ? '超窗' : '—' }}</td>
            </tr>
          </tbody></table></div>
        </details>
        <div class="trip-actions"><button type="button" :disabled="busy || Boolean(tripEditor) || !timeRepairFresh" @click="applyTimeRepair">{{ timeRepair.after.conflicts ? '确认本趟结果（仍有冲突）' : '确认本趟结果并接续下一趟' }}</button><button type="button" class="secondary" :disabled="busy" @click="timeRepair = null">关闭对比，保留当前路线</button></div>
      </section>
      <details v-if="context.savedPlan || context.resumedResult" open>
        <summary>插入顺序 · 待插入 {{ queue.length }} 点 · 已插入 {{ history.length }} 点</summary>
        <ol class="insertion-queue">
          <li v-for="(index, position) in queue" :key="index">
            {{ pointName(context.points[index]) }}
            <button type="button" class="secondary" :disabled="busy || position === 0" @click="moveQueue(position, -1)">上移</button>
            <button type="button" class="secondary" :disabled="busy || position === queue.length - 1" @click="moveQueue(position, 1)">下移</button>
          </li>
        </ol>
      </details>
      <p v-if="!context.savedPlan && queue.length" class="warning">仍有 {{ queue.length }} 个未分组点，返回配置可继续分配；保存时会保留待分配点。</p>
      <div class="flow-actual-distance-grid trip-mileage">
        <PlannedMileageCard :mileage="mileage" note="按每趟所选起终点统计。" />
      </div>
      <p class="muted">请用上移、下移调整整趟。每趟保留自己的起终点。第一趟从岗位分配中的首趟发车时间出发，后续趟接续上一趟结束时间；预计行程包含道路行驶与作业时间，点位分配时段不参与行程时间限制。</p>
      <p v-if="disconnectedTrips.length" class="warning">第{{ disconnectedTrips.join('、') }}趟的起点与上一趟终点不同，趟间接驳道路未计入总里程。</p>
      <div class="trip-actions trip-tabs">
        <button type="button" class="secondary" :class="{ active: resultTripId === null }" @click="resultTripId = null">全部趟次</button>
        <button v-for="(route, index) in routes" :key="route.id" type="button" class="secondary" :class="{ active: resultTripId === route.id }" @click="resultTripId = route.id">第{{ index + 1 }}趟</button>
      </div>
      <div class="trip-summary">
        <article v-for="(leg, index) in scheduled" v-show="resultTripId === null || resultTripId === routes[index].id" :key="routes[index].id" class="multi-route-card">
          <div class="trip-actions">
            <strong>第{{ index + 1 }}趟 · {{ leg.pointCount }}点 · {{ formatKg(leg.weightKg) }} · {{ formatKm(leg.distance) }} · {{ leg.startTime }}—{{ leg.endTime }}</strong>
            <button type="button" class="secondary" :disabled="busy || index === 0" @click="moveTrip(index, -1)">上移</button>
            <button type="button" class="secondary" :disabled="busy || index === routes.length - 1" @click="moveTrip(index, 1)">下移</button>
            <button type="button" class="secondary" :disabled="busy" @click="resultTripId = routes[index].id">单独查看</button>
            <button type="button" class="secondary" :disabled="busy" @click="openTripEditor(index)">调整路线</button>
            <button type="button" class="secondary" :disabled="busy || Boolean(tripEditor) || !repairStates[index].canRepair" @click="repairTimeWindows(index)">修正本趟时间窗</button>
            <small v-if="!repairStates[index].canRepair" class="warning">请先修正并确认第{{ repairStates[index].blockedBy + 1 }}趟</small>
            <small v-else-if="repairStates[index].confirmed" class="muted">本趟已确认 · 结束 {{ repairStates[index].endTime }}</small>
            <small v-else-if="!leg.violationCount" class="muted">本趟无时间窗冲突，后趟可继续修正</small>
            <small v-if="routes[index].timeBegin" class="muted">点位分配时段 {{ routes[index].timeBegin }}—{{ routes[index].timeEnd }}</small>
            <small v-if="!routes[index].acceptsInsertions" class="muted">本趟不接收待分配点</small>
            <small v-if="leg.weightKg > context.capacityKg + 1e-6" class="warning">超过额定载重</small>
            <small v-if="leg.violationCount" class="warning">时间窗冲突 {{ leg.violationCount }} 处</small>
          </div>
          <p>{{ leg.points.map(pointName).join(' → ') }}</p>
        </article>
      </div>
      <div v-if="selectedResultLeg" class="trip-point-details"><h3>第{{ selectedResultLeg.no }}趟点位与时间</h3>
        <table><thead><tr><th>顺序</th><th>点位</th><th>时间限制</th><th>到达</th><th>离开</th><th>校验</th></tr></thead><tbody>
          <tr v-for="(point, index) in selectedResultLeg.points" :key="index" :class="{ warning: point.timeWindowViolation }"><td>{{ index + 1 }}</td><td>{{ pointName(point) }}</td><td>{{ point.role === 'MIDDLE' ? pointRestrictionLabel(point) : '场站／途经点' }}</td><td>{{ point.arrivalTime }}</td><td>{{ point.departureTime }}</td><td>{{ point.timeWindowViolation ? '超窗' : '—' }}</td></tr>
        </tbody></table>
      </div>
      <RouteMapPanel :key="resultTripId ?? 'all'" :original-points="[]" :optimized-points="displayedLegs.flatMap(leg => leg.points)"
        :route-layers="displayedLayers" :playback-choices="playbackChoices" :focus-legend-on-click="true"
        :show-original="false" :optimized-label="selectedResultLeg ? `第${selectedResultLeg.no}趟` : '全部趟次'" />
    </template>
    <ManualRouteTest v-if="tripEditor" :result="tripEditor.result" :options="context.options" :title="'趟次分组方案'"
      :initial-route-no="tripEditor.routeNo" :initial-adjustment-mode="tripEditor.mode" :initial-select-all="tripEditor.mode === 'selected'"
      :apply-result="applyTripEditor" :resolve-road="tripEditor.resolveRoad" :comparison-road="tripEditor.resolveRoad" :resolve-selection="context.resolveSelection"
      :resolve-exact="tripEditor.resolveExact" :build-schedules="buildEditorSchedules" :is-violation="context.isViolation"
      @close="tripEditor = null" @save="saveEditorCopy" />
  </section>
</template>

<script setup>
import { computed, onBeforeUnmount, reactive, ref } from 'vue'
import RouteMapPanel from './RouteMapPanel.vue'
import ManualRouteTest from './ManualRouteTest.vue'
import PlannedMileageCard from './PlannedMileageCard.vue'
import TripGroupingPlot from './TripGroupingPlot.vue'
import { summarizeSingleTripMileage } from '../singleTripDetours.js'
import { buildAssignedTripSavePayload, scheduledAssignedTrips, applyAssignedTripOrderResult, tripEndpoint, assignPointsByTripTime, assignPointsByTripLocation, pointRestrictionLabel, tripTimeRange } from '../assignedTripPlanning.js'

import { repairAssignedTripOrder, assignedTripRepairStates, assignedTripRepairSignature } from '../assignedTripTimeRepair.js'
import { createAssignedTripEditorRoad, createAssignedTripEditorExact, assignedTripEditorSchedules } from '../assignedTripEditor.js'
import { createAssignedTripWorkspace } from '../assignedTripWorkspace.js'
import { balanceTripLoads } from '../tripLoadBalancing.js'

const props = defineProps({ context: { type: Object, required: true } })
const emit = defineEmits(['close', 'save', 'apply'])
const sourceContext = { ...props.context, points: props.context.initialSourcePoints || props.context.points }
const context = reactive({
  ...props.context, points: [...props.context.points],
  participation: sourceContext.participation || { mode: 'ALL', facilityIds: sourceContext.points.map(point => point.facilityId) }
})
const scopeMode = ref(sourceContext.schemes?.length ? 'SCHEME' : 'ALL')
const scopeSchemeId = ref(sourceContext.schemes?.find(scheme => scheme.id === sourceContext.activeSchemeId)?.id
  || sourceContext.schemes?.[0]?.id || '')
const scopeDay = ref(sourceContext.frequencyDays?.[0]?.day || 1)
const scopeQuery = ref('')
const frequencyBatch = ref('')
const customIndices = ref(sourceContext.points.map((_, index) => index))
const scopeVisiblePoints = computed(() => sourceContext.points.map((point, index) => ({ point, index }))
  .filter(({ point }) => pointName(point).toLowerCase().includes(scopeQuery.value.toLowerCase())))
const frequencyGroups = computed(() => {
  const groups = new Map()
  for (const point of sourceContext.points) {
    const key = point.frequencyKey || '未配置'
    groups.set(key, (groups.get(key) || 0) + 1)
  }
  return [...groups].map(([key, count]) => ({ key, count }))
})
let nextTripId = Math.max(0, ...(context.initialTrips || []).map(trip => Number(trip.id)))
let nextWaypointId = Math.min(-999, ...(context.initialTrips || []).flatMap(trip => trip.waypoints.map(point => Number(point.facilityId)))) - 1
let controller
const trips = ref(context.initialTrips || [])
const tripCount = ref(trips.value.length || 1)
const activeTrip = ref(0)
const remainingSelection = ref(context.initialRemainingSelection || context.points.map((_, index) => index))
const query = ref('')
const waypointName = ref('')
const longitude = ref('')
const latitude = ref('')
const routes = ref(context.initialRoutes || [])
const queue = ref(context.initialQueue || (context.savedPlan ? context.points.map((_, index) => index) : []))
const history = ref([])
const resultTripId = ref(null)
const tripEditor = ref(null)
const busy = ref(false)
const error = ref('')
const status = ref('')
const allocationPending = ref([])
const balanceMode = ref('FRONT')
const balancePreference = ref('GEO')
const targetRate = ref(100)
const balanceResult = ref(null)
const balanceUndo = ref(null)
const tripWeight = trip => trip.indices.reduce((sum, index) => sum + Number(context.points[index].estimatedWeightKg || 0), 0)


const editedTrip = computed(() => trips.value[activeTrip.value])
const assignedIndices = computed(() => new Set(trips.value.flatMap(trip => trip.indices)))
const pendingCount = computed(() => context.points.length - assignedIndices.value.size)
const selectedRemaining = computed(() => remainingSelection.value.filter(index => !assignedIndices.value.has(index)))
const activeSelection = computed(() => editedTrip.value?.indices || selectedRemaining.value)
const visiblePoints = computed(() => context.points.map((point, index) => ({ point, index })).filter(({ point, index }) =>
  (editedTrip.value || !assignedIndices.value.has(index)) && pointName(point).toLowerCase().includes(query.value.toLowerCase())))

const timeRepair = ref(null)
const repairing = ref(false)
const timeRepairFresh = computed(() => timeRepair.value?.baseline === routes.value && timeRepair.value?.signature === JSON.stringify(routes.value))
const scheduled = computed(() => scheduledAssignedTrips(routes.value, context.startMinutes, context.isViolation))
const repairStates = computed(() => assignedTripRepairStates(routes.value, context.startMinutes, context.isViolation))
const nextRepairTrip = computed(() => repairStates.value.find(state => state.canRepair && state.conflicts && !state.confirmed)?.index ?? -1)
const mileage = computed(() => summarizeSingleTripMileage(scheduled.value))
const disconnectedTrips = computed(() => routes.value.flatMap((route, index) => {
  if (index === 0) return []
  const previousEnd = routes.value[index - 1].points.at(-1)
  const start = route.points[0]
  return Number(start.longitude) === Number(previousEnd.longitude) &&
    Number(start.latitude) === Number(previousEnd.latitude) ? [] : [index + 1]
}))
const colors = ['#1976d2', '#f97316', '#109b62', '#a855f7', '#a26908']
const layers = computed(() => scheduled.value.map(leg => ({
  key: routes.value[leg.no - 1].id, label: `第${leg.no}趟`, color: colors[(leg.no - 1) % colors.length], points: leg.points, segments: leg.segments
})))
const selectedResultLeg = computed(() => resultTripId.value == null ? null : scheduled.value[routes.value.findIndex(route => route.id === resultTripId.value)])
const displayedLegs = computed(() => selectedResultLeg.value ? [selectedResultLeg.value] : scheduled.value)
const displayedLayers = computed(() => resultTripId.value == null ? layers.value : layers.value.filter(layer => layer.key === resultTripId.value))
const playbackChoices = computed(() => [{ key: 'optimized', label: selectedResultLeg.value ? `第${selectedResultLeg.value.no}趟` : '全部趟次',
  paths: displayedLegs.value.flatMap(leg => leg.segments.map(segment => segment.path).filter(path => path?.length >= 2)) }])

function pointName(point) {
  return String(point.facilityName || point.facilityId || '未命名点位')
}

function formatKg(kg) {
  return Number(kg).toFixed(1) + ' kg'
}

function formatWeight(kg) {
  return kg == null ? '重量未知' : formatKg(kg)
}

function formatKm(meters) {
  return (meters / 1000).toFixed(2) + ' km'
}

function changeScopeMode() {
  if (scopeMode.value === 'CUSTOM') {
    const included = new Set(context.points.map(point => String(point.facilityId)))
    customIndices.value = sourceContext.points.flatMap((point, index) => included.has(String(point.facilityId)) ? [index] : [])
  }
  applyScope()
}

function applyScope() {
  const indices = scopeMode.value === 'SCHEME'
    ? sourceContext.schemes?.find(scheme => scheme.id === scopeSchemeId.value)?.indices || []
    : scopeMode.value === 'DAY' ? sourceContext.frequencyDays?.find(day => day.day === scopeDay.value)?.indices || []
      : scopeMode.value === 'CUSTOM' ? customIndices.value : sourceContext.points.map((_, index) => index)
  const points = indices.map(index => sourceContext.points[index])
  const newIndex = new Map(points.map((point, index) => [String(point.facilityId), index]))
  const remap = indices => indices.flatMap(index => {
    const next = newIndex.get(String(context.points[index].facilityId))
    return next == null ? [] : [next]
  })
  const oldIds = new Set(context.points.map(point => String(point.facilityId)))
  const pending = remap(remainingSelection.value)
  for (const trip of trips.value) {
    trip.indices = remap(trip.indices)
    trip.lockedIndices = remap(trip.lockedIndices)
  }
  remainingSelection.value = [...pending, ...points.flatMap((point, index) => oldIds.has(String(point.facilityId)) ? [] : [index])]
  context.points = points
  context.participation = {
    mode: scopeMode.value, day: scopeMode.value === 'DAY' ? scopeDay.value : null,
    schemeId: scopeMode.value === 'SCHEME' ? scopeSchemeId.value : null,
    schemeName: scopeMode.value === 'SCHEME' ? sourceContext.schemes?.find(scheme => scheme.id === scopeSchemeId.value)?.name : null,
    facilityIds: points.map(point => point.facilityId)
  }
  balanceUndo.value = balanceResult.value = null
  allocationPending.value = []
  status.value = `本次参与范围已更新，共${points.length}点。`
  error.value = ''
}

function toggleScope(index, checked) {
  if (checked && !customIndices.value.includes(index)) customIndices.value.push(index)
  if (!checked) customIndices.value = customIndices.value.filter(item => item !== index)
  applyScope()
}

function batchScope(mode) {
  const indices = new Set(customIndices.value)
  for (const { index } of scopeVisiblePoints.value) {
    if (mode === 'ALL' || (mode === 'INVERT' && !indices.has(index))) indices.add(index)
    else indices.delete(index)
  }
  customIndices.value = [...indices].sort((a, b) => a - b)
  applyScope()
}

function batchFrequency(checked) {
  const indices = new Set(customIndices.value)
  sourceContext.points.forEach((point, index) => {
    if ((point.frequencyKey || '未配置') !== frequencyBatch.value) return
    if (checked) indices.add(index)
    else indices.delete(index)
  })
  customIndices.value = [...indices].sort((a, b) => a - b)
  applyScope()
}

function newTrip() {
  return {
    id: ++nextTripId,
    startKey: trips.value.at(-1)?.endKey || context.defaultStartKey,
    endKey: context.defaultEndKey,
    acceptsInsertions: true,
    timeBegin: '',
    timeEnd: '',
    indices: [],
    lockedIndices: [],
    targetLoadKg: '',
    waypoints: []
  }
}

function addTrip() {
  balanceUndo.value = balanceResult.value = null
  trips.value.push(newTrip())
  activeTrip.value = trips.value.length - 1
  tripCount.value = trips.value.length
}

if (!context.savedPlan && !routes.value.length) {
  addTrip()
  if (scopeMode.value === 'SCHEME') applyScope()
}

function setTripCount() {
  balanceUndo.value = balanceResult.value = null
  const count = Number(tripCount.value)
  error.value = ''
  if (!Number.isSafeInteger(count) || count < 1) {
    error.value = '请输入正整数趟数。'
    return
  }
  if (trips.value.slice(count).some(trip => trip.indices.length || trip.waypoints.length)) {
    error.value = '要移除的趟次还有点位，请逐趟删除。'
    return
  }
  trips.value.splice(count)
  while (trips.value.length < count) trips.value.push(newTrip())
  activeTrip.value = Math.min(Math.max(activeTrip.value, 0), trips.value.length - 1)
}

function removeTrip(index) {
  balanceUndo.value = balanceResult.value = null
  trips.value.splice(index, 1)
  activeTrip.value = Math.min(index, trips.value.length - 1)
  tripCount.value = trips.value.length
}

function setPointLocked(index, checked) {
  balanceResult.value = balanceUndo.value = null
  const locked = editedTrip.value.lockedIndices
  if (checked && !locked.includes(index)) locked.push(index)
  if (!checked && locked.includes(index)) locked.splice(locked.indexOf(index), 1)
}

function togglePoint(index, checked) {
  if (editedTrip.value) setPointLocked(index, checked)
  const selection = editedTrip.value?.indices || remainingSelection.value
  if (checked && !selection.includes(index)) selection.push(index)
  if (!checked && selection.includes(index)) selection.splice(selection.indexOf(index), 1)
  if (editedTrip.value && checked) remainingSelection.value = remainingSelection.value.filter(item => item !== index)
}

function selectVisible(checked) {
  for (const { index } of visiblePoints.value) togglePoint(index, checked)
}

function addWaypoint() {
  if (longitude.value === '' || latitude.value === '' || !Number.isFinite(longitude.value) || !Number.isFinite(latitude.value)
      || Math.abs(longitude.value) > 180 || Math.abs(latitude.value) > 90) {
    error.value = '请输入有效的经纬度。'
    return
  }
  editedTrip.value.waypoints.push({ facilityId: nextWaypointId--, longitude: longitude.value, latitude: latitude.value,
    facilityName: waypointName.value || `途经点 ${editedTrip.value.waypoints.length + 1}`, role: 'VIA', weightSource: 'ANCHOR' })
  error.value = ''
  waypointName.value = longitude.value = latitude.value = ''
}

async function run(message, work) {
  busy.value = true
  error.value = ''
  status.value = message
  controller = new AbortController()
  try {
    await work(controller.signal)
  } catch (err) {
    if (!controller.signal.aborted) error.value = err.message || String(err)
    status.value = ''
  } finally {
    busy.value = false
    controller = null
  }
}

function adjustLoads() {
  error.value = ''
  try {
    const result = balanceTripLoads(trips.value, context.points, context.capacityKg,
      { mode: balanceMode.value, targetRate: targetRate.value, preference: balancePreference.value }, context.isViolation)
    balanceUndo.value = trips.value.map(trip => ({ id: trip.id, indices: [...trip.indices] }))
    trips.value.forEach((trip, index) => { trip.indices = result.indices[index] })
    balanceResult.value = result
    status.value = `装载调整完成，共 ${result.moves.length} 步转移／交换。`
  } catch (err) { error.value = err.message }
}

function undoBalance() {
  if (!balanceUndo.value) return
  balanceUndo.value.forEach(saved => {
    const trip = trips.value.find(trip => trip.id === saved.id)
    if (trip) trip.indices = [...saved.indices]
  })
  balanceUndo.value = balanceResult.value = null
  status.value = '已恢复本次装载调整前的分组。'
}

function autoAssignLocation() {
  balanceUndo.value = balanceResult.value = null
  error.value = ''
  status.value = ''
  try {
    const result = assignPointsByTripLocation(trips.value, context.points, context.isViolation)
    trips.value.forEach((trip, index) => { trip.indices = result.indices[index] })
    remainingSelection.value = remainingSelection.value.filter(index => !result.indices.flat().includes(index))
    allocationPending.value = result.pending
    status.value = `按位置分组完成：本次分配 ${result.assignedCount} 点；${result.indices.map((items, index) => `第${index + 1}趟 ${items.length} 点`).join('、')}；待分配 ${result.pending.length} 点。`
  } catch (err) { error.value = err.message }
}

function autoAssign() {
  balanceUndo.value = balanceResult.value = null
  error.value = ''
  status.value = ''
  try {
    const result = assignPointsByTripTime(trips.value, context.points, context.isViolation)
    trips.value.forEach((trip, index) => {
      trip.indices = result.indices[index]
      const timeAssigned = trip.indices.filter(i => ['allowTimeBegin', 'allowTimeEnd', 'barredTimeBegin', 'barredTimeEnd']
        .some(key => context.points[i][key]))
      trip.lockedIndices = [...new Set([...trip.lockedIndices, ...timeAssigned])].filter(i => trip.indices.includes(i))
    })
    remainingSelection.value = remainingSelection.value.filter(index => !result.indices.flat().includes(index))
    allocationPending.value = result.pending
    status.value = `本次自动分配 ${result.assignedCount} 点；各趟现有 ${result.indices.map((items, index) => `第${index + 1}趟 ${items.length} 点`).join('、')}；待安排 ${result.pending.length} 点。时间分配点已锁定本趟，可手动取消锁定。`
  } catch (err) { error.value = err.message }
}

function generate() {
  return run('正在优化各趟必收点…', async signal => {
    trips.value.forEach(trip => { if (trip.timeBegin || trip.timeEnd) tripTimeRange(trip) })
    const inputs = trips.value.map(trip => ({
      acceptsInsertions: trip.acceptsInsertions,
      points: [
        tripEndpoint(context.anchors.find(anchor => anchor.key === trip.startKey), 'START'),
        ...trip.waypoints,
        ...trip.indices.map(index => ({ ...context.points[index], role: 'MIDDLE' })),
        tripEndpoint(context.anchors.find(anchor => anchor.key === trip.endKey), 'END')
      ]
    }))
    const result = await context.resolve(inputs, null, signal)
    if (signal.aborted) return
    routes.value = result.routes.map((route, index) => ({ ...route, id: trips.value[index].id, timeBegin: trips.value[index].timeBegin, timeEnd: trips.value[index].timeEnd, targetLoadKg: trips.value[index].targetLoadKg, lockedFacilityIds: trips.value[index].lockedIndices.map(i => context.points[i].facilityId), acceptsInsertions: inputs[index].acceptsInsertions }))
    queue.value = [...selectedRemaining.value]
    history.value = []
    status.value = `已生成 ${routes.value.length} 趟。`
  })
}

function insertNext() {
  if (!queue.value.length) return
  const index = queue.value[0]
  const point = context.points[index]
  return run(`正在寻找「${pointName(point)}」的最小增程位置…`, async signal => {
    const input = routes.value.map(({ points, acceptsInsertions }) => ({ points, acceptsInsertions }))
    const result = await context.resolve(input, { ...point, role: 'MIDDLE' }, signal)
    if (signal.aborted) return
    const previous = routes.value[result.tripIndex]
    history.value.push({ index, previous })
    routes.value[result.tripIndex] = { ...previous, ...result.routes[0] }
    queue.value.shift()
    status.value = `已将「${pointName(point)}」插入第${result.tripIndex + 1}趟，里程变化 ${formatKm(result.increaseMeters)}。`
  })
}

function undo() {
  const entry = history.value.pop()
  if (!entry) return
  const trip = routes.value.findIndex(route => route.id === entry.previous.id)
  routes.value[trip] = entry.previous
  queue.value.unshift(entry.index)
  error.value = ''
  status.value = `已回退「${pointName(context.points[entry.index])}」。`
}

function moveQueue(index, delta) {
  const [point] = queue.value.splice(index, 1)
  queue.value.splice(index + delta, 0, point)
}

function moveTrip(index, delta) {
  const [route] = routes.value.splice(index, 1)
  routes.value.splice(index + delta, 0, route)
  status.value = ''
}

function buildEditorSchedules(result) {
  return assignedTripEditorSchedules(result, context.startMinutes, context.isViolation)
}

function openTripEditor(index, mode = 'manual') {
  const payload = buildAssignedTripSavePayload(scheduled.value, context, queue.value, disconnectedTrips.value)
  const resolveRoad = createAssignedTripEditorRoad(routes.value, context.resolveRoad)
  tripEditor.value = { routeNo: index + 1, mode, baseline: routes.value,
    resolveRoad, resolveExact: createAssignedTripEditorExact(resolveRoad, context.resolveExact),
    result: JSON.parse(JSON.stringify({ ...payload.summary, routes: payload.routes, planningStrategy: 'ASSIGNED_TRIPS' })) }
}

async function applyTripEditor(result, conflicts) {
  if (!tripEditor.value || tripEditor.value.baseline !== routes.value) throw new Error('原趟次方案已变化，请重新打开调整窗口。')
  routes.value = applyAssignedTripOrderResult(routes.value, result)
  history.value = []
  status.value = `已应用趟内调序，道路、里程及时间已更新；所校验时间窗冲突 ${conflicts} 次。可应用结果返回岗位分配，或保存到方案库。`
}

function saveEditorCopy(payload) {
  // Preserve assigned-trip metadata and pending points when saving from the shared editor.
  if (!tripEditor.value || tripEditor.value.baseline !== routes.value) throw new Error('原趟次方案已变化，请重新打开调整窗口。')
  routes.value = applyAssignedTripOrderResult(routes.value, { routes: payload.routes })
  history.value = []
  tripEditor.value = null
  save()
}

function repairTimeWindows(index) {
  if (!repairStates.value[index]?.canRepair) { error.value = '请先修正并确认前面有冲突的趟次。'; return }
  timeRepair.value = null
  const baseline = routes.value
  const signature = JSON.stringify(baseline)
  return run(`正在修正第${index + 1}趟时间窗…`, async signal => {
    repairing.value = true
    try {
      const result = await repairAssignedTripOrder({ routes: baseline, tripIndex: index, startMinutes: context.startMinutes,
        isViolation: context.isViolation, resolveRoad: context.resolveRoad, options: context.options, signal,
        onProgress: progress => { status.value = `第${index + 1}趟时间窗修正：已检查 ${progress.evaluations} 个候选，采用 ${progress.accepted} 轮改善（整组 ${progress.blockMoves} 次），正在尝试 ${progress.candidateSize} 点${progress.candidateSize > 1 ? '整组' : '移动'}。` } })
      if (signal.aborted) return
      timeRepair.value = { ...result, baseline, signature }
      status.value = result.improved ? '本趟修正对比已生成，原路线保留；请确认本趟结果后再修下一趟。'
        : result.before.conflicts ? '本次搜索未找到更好的可用点序，原路线保留。' : '当前路线未发现时间窗冲突，无需修正。'
    } finally { repairing.value = false }
  })
}

function applyTimeRepair() {
  const result = timeRepair.value
  if (!result || !timeRepairFresh.value) { error.value = '原路线已变化，请重新执行时间窗修正。'; return }
  routes.value = applyAssignedTripOrderResult(routes.value, { routes: result.routes })
  routes.value[result.tripIndex].timeWindowRepairConfirmation = assignedTripRepairSignature(routes.value, context.startMinutes, result.tripIndex)
  history.value = []
  timeRepair.value = null
  status.value = `第${result.tripIndex + 1}趟已确认，结束时间 ${scheduled.value[result.tripIndex].points.at(-1).departureTime}；可继续修正下一趟。可应用结果返回岗位分配，或保存到方案库。`
}

function editConfiguration() {
  resultTripId.value = null
  routes.value = []
  history.value = []
  status.value = ''
  error.value = ''
}

function applyAndReturn() {
  try {
    const payload = buildAssignedTripSavePayload(scheduled.value, context, queue.value, disconnectedTrips.value)
    emit('apply', createAssignedTripWorkspace(payload, context, { sourcePoints: sourceContext.points,
      routes: routes.value, trips: trips.value, queue: queue.value, remainingSelection: remainingSelection.value }))
  } catch (cause) { error.value = cause.message }
}

function save() {
  emit('save', buildAssignedTripSavePayload(scheduled.value, context, queue.value, disconnectedTrips.value))
}

onBeforeUnmount(() => controller?.abort())
</script>

<style scoped>
.assigned-trip-planning { padding: 16px; }
.trip-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.trip-tabs, fieldset, .waypoint-entry, details { margin: 12px 0; }
fieldset { min-width: 0; border: 1px solid #dce7f1; border-radius: 6px; }
.trip-actions input[type=number] { width: 120px; }
.assignment-point-list { max-height: 370px; overflow: auto; }
.insertion-queue { max-height: 280px; overflow: auto; }
.insertion-queue li { margin-block: 4px; }
.trip-mileage { margin-top: 12px; }
.trip-summary { display: grid; gap: 8px; margin-bottom: 12px; }
.trip-summary .multi-route-card { text-align: left; }
.trip-summary p { margin: 6px 0 0; }
.trip-point-details { overflow: auto; max-height: 420px; margin-bottom: 12px; }
.trip-point-details table { width: 100%; }
</style>
