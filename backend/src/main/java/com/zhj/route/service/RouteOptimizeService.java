package com.zhj.route.service;

import com.zhj.route.algorithm.InsertionEvaluation;

import com.zhj.route.algorithm.FacilityTimeWindow;
import com.zhj.route.algorithm.ExactRouteOptimizer;
import com.zhj.route.algorithm.RouteOptimizationResult;
import com.zhj.route.algorithm.RoutePoint;
import com.zhj.route.algorithm.SingleRouteOptimizer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashSet;
import java.util.HashMap;
import java.util.List;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.DoublePredicate;
import java.util.concurrent.CancellationException;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;

@Service
public class RouteOptimizeService {
    private static final Logger log = LoggerFactory.getLogger(RouteOptimizeService.class);
    private static final String STRATEGY_DIRECT_GROUP = "DIRECT_GROUP";
    private static final String STRATEGY_DIRECT_GROUP_ROAD_REFINE = "DIRECT_GROUP_ROAD_REFINE";
    private static final String STRATEGY_ROAD_GLOBAL = "ROAD_GLOBAL";

    private final RouteQueryService routeQueryService;
    private final RouteMapPathService routeMapPathService;
    private final RouteOptimizeTraceService traceService;
    private final SingleRouteOptimizer singleRouteOptimizer = new SingleRouteOptimizer();
    private final ExecutorService multiRouteExecutor = Executors.newFixedThreadPool(2);
    private final Map<String, MultiRouteTask> multiRouteTasks = new ConcurrentHashMap<String, MultiRouteTask>();

    public RouteOptimizeService(RouteQueryService routeQueryService, RouteMapPathService routeMapPathService, RouteOptimizeTraceService traceService) {
        this.routeQueryService = routeQueryService;
        this.routeMapPathService = routeMapPathService;
        this.traceService = traceService;
    }

    public Map<String, Object> optimizePreview(Map<String, Object> request) {
        long startedAt = System.currentTimeMillis();
        Object routeIdValue = request.get("routeId");
        Object pointsValue = request.get("points");
        boolean inlinePointMode = pointsValue instanceof List;
        if (routeIdValue == null && !inlinePointMode) {
            throw new IllegalArgumentException("routeId or points is required");
        }

        Long routeId = routeIdValue == null ? null : Long.valueOf(String.valueOf(routeIdValue));
        boolean useRoadPath = useRoadPath(request);
        boolean displayRoadPath = displayRoadPath(request, useRoadPath);
        DistanceContext distanceContext = new DistanceContext(useRoadPath, useRoadPath);
        DistanceContext displayContext = displayRoadPath == useRoadPath ? distanceContext : new DistanceContext(displayRoadPath, false);
        List<Map<String, Object>> planRows;
        if (inlinePointMode) {
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> rows = (List<Map<String, Object>>) pointsValue;
            planRows = rows;
        } else {
            planRows = routeQueryService.routePlanPoints(routeId);
        }
        planRows = normalizeInputAnchorIds(planRows, request);
        List<RoutePoint> points = toRoutePoints(planRows);
        distanceContext.preload(points);
        if (displayContext != distanceContext) {
            displayContext.preload(points);
        }
        log.info("Single route optimize started: routeId={}, points={}, mode={}, displayMode={}, ratedKg={}, targetRate={}",
                routeId, points.size(), useRoadPath ? "ROAD" : "DIRECT", displayRoadPath ? "ROAD" : "DIRECT", ratedCapacityKg(request), targetLoadRate(request));
        Set<Long> feedbackFacilityIds = toLongSet(request.get("feedbackFacilityIds"));
        boolean feedbackMode = !feedbackFacilityIds.isEmpty();
        RouteOptimizationResult optimization = feedbackMode
                ? singleRouteOptimizer.optimizeWithFeedback(points, feedbackFacilityIds, distanceContext)
                : singleRouteOptimizer.optimize(points, distanceContext);
        List<Map<String, Object>> originalSegments = segmentViews(optimization.getOriginalPoints(), speedProfile(request), displayContext);
        List<Map<String, Object>> segments = segmentViews(optimization.getOptimizedPoints(), speedProfile(request), displayContext);
        Double roadOriginalDistance = displayRoadPath ? round(sumSegmentDistance(originalSegments)) : null;
        Double roadOptimizedDistance = displayRoadPath ? round(sumSegmentDistance(segments)) : null;

        Map<String, Object> result = new HashMap<String, Object>();
        result.put("routeId", routeId);
        result.put("status", points.size() < 3 ? "UNCHANGED" : "DONE");
        result.put("message", feedbackMode
                ? "已按不当路线反馈点进行局部调整，未标记点位保持原有相对顺序。"
                : buildMessage(points, useRoadPath));
        result.put("feedbackMode", feedbackMode);
        result.put("feedbackFacilityIds", feedbackFacilityIds);
        result.put("pointCount", points.size());
        result.put("originalSequence", sequence(optimization.getOriginalPoints()));
        result.put("optimizedSequence", sequence(optimization.getOptimizedPoints()));
        result.put("distanceMode", useRoadPath ? "ROAD" : "DIRECT");
        result.put("displayMode", displayRoadPath ? "ROAD" : "DIRECT");
        result.put("optimizerCostSource", useRoadPath ? "OD_OR_BAIDU" : "DIRECT");
        result.put("displayPathSource", displayRoadPath ? "OD_OR_BAIDU" : "DIRECT");
        result.put("originalDistance", round(optimization.getOriginalDistance()));
        result.put("optimizedDistance", round(optimization.getOptimizedDistance()));
        result.put("distanceDelta", round(optimization.getOriginalDistance() - optimization.getOptimizedDistance()));
        result.put("savedDistance", round(optimization.getSavedDistance()));
        result.put("savedRate", round(optimization.getSavedRate()));
        result.put("directOriginalDistance", round(singleRouteOptimizer.totalDistance(optimization.getOriginalPoints())));
        result.put("directOptimizedDistance", round(singleRouteOptimizer.totalDistance(optimization.getOptimizedPoints())));
        result.put("roadOriginalDistance", roadOriginalDistance);
        result.put("roadOptimizedDistance", roadOptimizedDistance);
        result.put("originalPathDistance", round(sumSegmentDistance(originalSegments)));
        result.put("originalPathDurationMinutes", round(sumSegmentDuration(originalSegments)));
        result.put("estimatedWeightKg", round(sumEstimatedWeight(points)));
        result.put("estimatedVolumeLiter", round(sumEstimatedVolume(points)));
        result.put("ratedCapacityKg", round(ratedCapacityKg(request)));
        result.put("targetLoadRate", round(targetLoadRate(request)));
        result.put("targetLoadWeightKg", round(ratedCapacityKg(request) * targetLoadRate(request)));
        result.put("loadRate", loadRate(points, request));
        result.put("pathDistance", round(sumSegmentDistance(segments)));
        result.put("pathDurationMinutes", round(sumSegmentDuration(segments)));
        result.put("points", pointViews(optimization.getOptimizedPoints()));
        result.put("originalSegments", originalSegments);
        result.put("segments", segments);
        result.put("polyline", polyline(optimization.getOptimizedPoints()));
        log.info("Single route optimize finished: routeId={}, status={}, elapsed={}ms, original={}m, optimized={}m, delta={}m, odStats={}, displayStats={}",
                routeId, result.get("status"), System.currentTimeMillis() - startedAt,
                result.get("originalDistance"), result.get("optimizedDistance"), result.get("distanceDelta"), distanceContext.summary(), displayContext.summary());
        return result;
    }

    public Map<String, Object> startMultiPreviewTask(Map<String, Object> request) {
        final MultiRouteTask task = new MultiRouteTask(UUID.randomUUID().toString());
        final Map<String, Object> taskRequest = new HashMap<String, Object>(request);
        multiRouteTasks.put(task.taskId, task);
        task.future = multiRouteExecutor.submit(new Runnable() {
            @Override
            public void run() {
                try {
                    task.update("RUNNING", "PREPARE", "正在整理本批点位");
                    Map<String, Object> result = optimizeMultiPreview(taskRequest, task);
                    if (task.cancelled) {
                        task.cancelled();
                        return;
                    }
                    task.complete(result);
                } catch (CancellationException e) {
                    task.cancelled();
                } catch (Exception e) {
                    task.fail(e);
                    log.warn("Multi route task failed: taskId={}, {}", task.taskId, e.getMessage(), e);
                }
            }
        });
        return task.view(false);
    }

    public Map<String, Object> multiPreviewTask(String taskId) {
        MultiRouteTask task = multiRouteTasks.get(taskId);
        if (task == null) {
            Map<String, Object> missing = new HashMap<String, Object>();
            missing.put("taskId", taskId);
            missing.put("status", "NOT_FOUND");
            missing.put("message", "任务不存在或已被清理");
            return missing;
        }
        return task.view(true);
    }

    public Map<String, Object> cancelMultiPreviewTask(String taskId) {
        MultiRouteTask task = multiRouteTasks.get(taskId);
        if (task == null) {
            Map<String, Object> missing = new HashMap<String, Object>();
            missing.put("taskId", taskId);
            missing.put("status", "NOT_FOUND");
            missing.put("message", "任务不存在或已被清理");
            return missing;
        }
        task.cancel();
        return task.view(false);
    }

    public Map<String, Object> optimizeMultiPreview(Map<String, Object> request) {
        return optimizeMultiPreview(request, null);
    }

    public Map<String,Object> optimizeJointBackbone(Map<String,Object> request, java.util.function.Consumer<Map<String,Object>> progress) {
        MultiRouteTask task=new MultiRouteTask(UUID.randomUUID().toString());
        task.onProgress=progress;
        return optimizeMultiPreview(request,task);
    }

    private Map<String, Object> optimizeMultiPreview(Map<String, Object> request, MultiRouteTask task) {
        long startedAt = System.currentTimeMillis();
        Object routeIdValue = request.get("routeId");
        Object unitIdValue = request.get("unitId");
        Object pointsValue = request.get("points");
        boolean inlinePointMode = pointsValue instanceof List;
        if (routeIdValue == null && unitIdValue == null && !inlinePointMode) {
            throw new IllegalArgumentException("routeId, unitId or points is required");
        }

        Long routeId = routeIdValue == null ? null : Long.valueOf(String.valueOf(routeIdValue));
        String unitId = unitIdValue == null ? null : String.valueOf(unitIdValue);
        boolean companyMode = routeId == null && !inlinePointMode;
        List<RoutePoint> sourcePoints;
        if (inlinePointMode) {
            @SuppressWarnings("unchecked")
            List<Map<String, Object>> rows = (List<Map<String, Object>>) pointsValue;
            List<Map<String,Object>> collectionRows=hasAnchorCoordinate(request,"start") || hasAnchorCoordinate(request,"end")
                    ? PlanningPointFilter.collections(rows) : withoutInteriorDisposal(rows);
            sourcePoints = toRoutePoints(normalizeInputAnchorIds(collectionRows, request));
        } else {
            List<Map<String,Object>> rows=companyMode?routeQueryService.companyFacilityPoints(unitId):routeQueryService.routePlanPoints(routeId);
            List<Map<String,Object>> collectionRows=companyMode || hasAnchorCoordinate(request,"start") || hasAnchorCoordinate(request,"end")
                    ? PlanningPointFilter.collections(rows) : withoutInteriorDisposal(rows);
            sourcePoints = toRoutePoints(normalizeInputAnchorIds(collectionRows, request));
        }
        sourcePoints = filterByRequestedFacilities(sourcePoints, request);
        final boolean weightedInsertion = InsertionEvaluation.weighted(request)
                && sourcePoints.stream().anyMatch(point -> !"ANCHOR".equals(point.getWeightSource())
                    && point.getEstimatedWeightKg() != null && point.getEstimatedWeightKg() > 0);

        boolean explicitAnchors = hasAnchorCoordinate(request, "start") || hasAnchorCoordinate(request, "end");
        if (explicitAnchors) {
            sourcePoints = withoutInputAnchors(sourcePoints);
        }
        List<Map<String, Object>> routes = new ArrayList<Map<String, Object>>();
        List<RoutePoint> unassigned = new ArrayList<RoutePoint>();
        double ratedCapacityKg = defaultedRatedCapacityKg(request);
        double targetLoadRate = targetLoadRate(request);
        double targetLoadWeightKg = ratedCapacityKg * targetLoadRate;
        double maxCapacityKg = maxCapacityKg(request, ratedCapacityKg);

        if (sourcePoints.isEmpty()) {
            Map<String, Object> result = new HashMap<String, Object>();
            result.put("routeId", routeId);
            result.put("unitId", unitId);
            result.put("status", "UNCHANGED");
            result.put("message", "没有可用于多路线生成的点位。");
            result.put("routes", routes);
            result.put("unassignedPoints", pointViews(sourcePoints));
            result.put("unassignedPointCount", sourcePoints.size());
            return result;
        }

        List<RoutePoint> remaining = new ArrayList<RoutePoint>();
        RoutePoint start;
        RoutePoint end;
        if (companyMode) {
            start = anchorPoint(request, sourcePoints, "start", -1L, "临时起点");
            end = anchorPoint(request, sourcePoints, "end", -2L, "临时终点");
            remaining.addAll(sourcePoints);
        } else if (sourcePoints.size() < 3 && !explicitAnchors) {
            Map<String, Object> result = new HashMap<String, Object>();
            result.put("routeId", routeId);
            result.put("unitId", unitId);
            result.put("status", "UNCHANGED");
            result.put("message", "该路线点位不足 3 个，无法拆分多路线。");
            result.put("routes", routes);
            result.put("unassignedPoints", pointViews(sourcePoints));
            result.put("unassignedPointCount", sourcePoints.size());
            return result;
        } else {
            boolean requestAnchors = hasAnchorCoordinate(request, "start") || hasAnchorCoordinate(request, "end");
            if (requestAnchors) {
                start = anchorPoint(request, sourcePoints, "start", -1L, "拆分起点");
                end = anchorPoint(request, sourcePoints, "end", -2L, "拆分终点");
                remaining.addAll(sourcePoints);
            } else {
                start = sourcePoints.get(0);
                end = sourcePoints.get(sourcePoints.size() - 1);
                remaining.addAll(sourcePoints.subList(1, sourcePoints.size() - 1));
            }
        }

        String planningStrategy = multiRouteStrategy(request);
        boolean useRoadPath = multiRouteUsesRoadPath(planningStrategy, request);
        boolean refineWithRoad = multiRouteRefinesWithRoad(planningStrategy);
        RouteOptimizeTraceService.TraceHandle trace = traceService.start(request, pointViews(sourcePoints), unitId, routeId, planningStrategy, dispatchMode(request));
        boolean displayRoadPath = displayRoadPath(request, false);
        DistanceContext distanceContext = new DistanceContext(useRoadPath, useRoadPath);
        DistanceContext refineContext = refineWithRoad ? new DistanceContext(true, true) : distanceContext;
        DistanceContext displayContext = displayRoadPath
                ? (refineWithRoad ? refineContext : (useRoadPath ? distanceContext : new DistanceContext(true, false)))
                : new DistanceContext(false, false);
        List<DispatchTrip> dispatchPlan = buildDispatchPlan(request, start, end, ratedCapacityKg, maxCapacityKg, targetLoadRate);
        if (Boolean.TRUE.equals(request.get("singleUncappedTrip")) && dispatchPlan.size() != 1) {
            throw new IllegalArgumentException("singleUncappedTrip requires exactly one dispatch trip");
        }
        if (task != null) {
            task.prepare(sourcePoints.size(), dispatchPlan.size(), planningStrategy);
        }
        List<RoutePoint> endCandidates = endCandidates(request, end);
        List<RoutePoint> matrixPoints = distancePoints(sourcePoints, dispatchPlan, endCandidates);
        if (task != null) {
            task.update("RUNNING", useRoadPath ? "OD_PRELOAD" : "DIRECT_DISTANCE",
                    useRoadPath ? "正在批量读取 OD 缓存" : "正在构建直线距离矩阵");
        }
        distanceContext.preload(matrixPoints);
        if (task != null) {
            task.update("RUNNING", useRoadPath ? "PAIR_RESOLVE" : "DIRECT_DISTANCE",
                    useRoadPath ? "正在补齐全部有向道路 OD 点对，完成后开始路线计算" : "正在构建直线距离矩阵");
        }
        if (useRoadPath) {
            distanceContext.ensureRoadPaths(matrixPoints);
        }
        MatrixDistanceContext routeDistanceContext = new MatrixDistanceContext(matrixPoints, distanceContext);
        if (displayContext != distanceContext && displayContext != refineContext) {
            displayContext.preload(matrixPoints);
        }
        log.info("Multi route optimize started: routeId={}, unitId={}, companyMode={}, candidatePoints={}, dispatchTrips={}, strategy={}, mode={}, displayMode={}, targetLoadKg={}, maxKg={}",
                routeId, unitId, companyMode, sourcePoints.size(), dispatchPlan.size(), planningStrategy, useRoadPath ? "ROAD" : "DIRECT", displayRoadPath ? "ROAD" : "DIRECT", targetLoadWeightKg, maxCapacityKg);
        int routeNo = 1;
        boolean workHoursDispatch = "WORK_HOURS".equals(dispatchMode(request));
        double workLimitMinutes = positiveOrDefault(request, "workHours", 8D) * 60D;
        Map<String, RoutePoint> lastEndByVehicle = new HashMap<String, RoutePoint>();
        Map<String, Double> workedMinutesByVehicle = new HashMap<String, Double>();
        for (DispatchTrip trip : dispatchPlan) {
            assertNotCancelled(task);
            if (remaining.isEmpty()) {
                break;
            }
            if (task != null) {
                task.route(routeNo, dispatchPlan.size(), trip.vehicleName, trip.tripNo, "ROUTE_BUILD",
                        "正在生成第 " + routeNo + " 趟路线", 0, remaining.size());
            }
            RoutePoint effectiveStart = trip.tripNo == 1 ? trip.start : lastEndByVehicle.get(trip.vehicleId);
            if (effectiveStart == null) {
                effectiveStart = trip.start;
            }
            double workedMinutes = valueOrZero(workedMinutesByVehicle.get(trip.vehicleId));
            double timeBudgetMinutes = workHoursDispatch ? workLimitMinutes - workedMinutes : -1D;
            if (workHoursDispatch && timeBudgetMinutes <= 0D) {
                continue;
            }
            long routeStartedAt = System.currentTimeMillis();
            routeDistanceContext.resetRouteStats();
            RouteChoice routeChoice = chooseBestEndRoute(trip, effectiveStart, endCandidates, remaining,
                    request, timeBudgetMinutes, routeDistanceContext, trace, routeNo);
            List<RoutePoint> capacityRoute = routeChoice.route;
            List<RoutePoint> route = capacityRoute;
            DispatchTrip effectiveTrip = trip.withStartAndEnd(effectiveStart, routeChoice.end);
            if (refineWithRoad) {
                if (task != null) {
                    task.route(routeNo, dispatchPlan.size(), trip.vehicleName, trip.tripNo, "ROUTE_REFINE",
                            "正在道路精排第 " + routeNo + " 趟路线", collectedPoints(route).size(), remaining.size());
                }
                route = refineRouteWithRoad(route, refineContext, weightedInsertion);
                if (workHoursDispatch && estimatedRouteDuration(route, request, refineContext) > timeBudgetMinutes) {
                    route = capacityRoute;
                }
            }
            List<RoutePoint> collected = collectedPoints(route);
            if (collected.isEmpty()) {
                if (workHoursDispatch) {
                    continue;
                }
                break;
            }
            remaining.removeAll(collected);
            if (task != null) {
                task.route(routeNo, dispatchPlan.size(), trip.vehicleName, trip.tripNo, "SEGMENT_BUILD",
                        "正在整理第 " + routeNo + " 趟地图数据", collected.size(), remaining.size());
            }
            DistanceContext planningContext = refineWithRoad ? refineContext : distanceContext;
            Map<String, Object> routeView = multiRouteView(routeNo, route, request, effectiveTrip,
                    planningContext, displayContext, useRoadPath || refineWithRoad);
            lastEndByVehicle.put(effectiveTrip.vehicleId, effectiveTrip.end);
            if (workHoursDispatch) {
                Double routeMinutes = toDouble(routeView.get("totalDurationMinutes"));
                double currentWorkedMinutes = workedMinutes + (routeMinutes == null ? 0D : routeMinutes);
                workedMinutesByVehicle.put(effectiveTrip.vehicleId, currentWorkedMinutes);
                routeView.put("vehicleWorkedMinutes", round(currentWorkedMinutes));
                routeView.put("vehicleRemainingMinutes", round(Math.max(0D, workLimitMinutes - currentWorkedMinutes)));
            }
            routes.add(routeView);
            if (task != null) {
                task.routeDone(routeNo, routes.size(), pointsInRoutes(routes), remaining.size());
            }
            log.info("Multi route built: routeNo={}, vehicle={}, tripNo={}, points={}, weightKg={}, distance={}, remaining={}, routeElapsed={}ms, matrixStats={}",
                    routeNo, trip.vehicleName, trip.tripNo, routeView.get("pointCount"), routeView.get("estimatedWeightKg"),
                    routeView.get("distance"), remaining.size(), System.currentTimeMillis() - routeStartedAt, routeDistanceContext.routeSummary());
            routeNo++;
        }

        unassigned.addAll(remaining);

        Map<String, Object> result = new HashMap<String, Object>();
        result.put("routeId", routeId);
        result.put("unitId", unitId);
        result.put("status", unassigned.isEmpty() ? "DONE" : "PARTIAL");
        result.put("message", buildMultiMessage(companyMode, planningStrategy));
        result.put("sourcePointCount", sourcePoints.size());
        result.put("candidatePointCount", remaining.size() + pointsInRoutes(routes));
        result.put("routeCount", routes.size());
        result.put("assignedPointCount", pointsInRoutes(routes));
        result.put("unassignedPointCount", unassigned.size());
        result.put("estimatedWeightKg", round(sumEstimatedWeight(sourcePoints)));
        result.put("assignedWeightKg", round(sumAssignedWeight(routes)));
        result.put("unassignedWeightKg", round(sumEstimatedWeight(unassigned)));
        result.put("ratedCapacityKg", round(ratedCapacityKg));
        result.put("targetLoadRate", round(targetLoadRate));
        result.put("targetLoadWeightKg", round(targetLoadWeightKg));
        result.put("maxCapacityKg", round(maxCapacityKg));
        result.put("terminalUnloadMinutes", round(terminalUnloadDuration(request)));
        result.put("planningStrategy", planningStrategy);
        result.put("insertionEvaluation", InsertionEvaluation.weighted(request) ? "PER_KG" : "DISTANCE");
        result.put("weightedInsertionActive", weightedInsertion);
        result.put("weightEstimateWarning", InsertionEvaluation.weighted(request) && !weightedInsertion
                ? "全部收运点缺少有效重量，已按距离增量排序；请补录重量后重新生成。" : "");

        result.put("distanceMode", useRoadPath ? "ROAD" : "DIRECT");
        result.put("refineMode", refineWithRoad ? "ROAD" : "NONE");
        result.put("displayMode", displayRoadPath ? "ROAD" : "DIRECT");
        result.put("optimizerCostSource", useRoadPath ? "OD_OR_BAIDU" : (refineWithRoad ? "DIRECT_THEN_OD_REFINE" : "DIRECT"));
        result.put("displayPathSource", displayRoadPath ? "OD_OR_BAIDU" : "DIRECT");
        result.put("dispatchMode", dispatchMode(request));
        result.put("dispatchTripCount", workHoursDispatch ? routes.size() : dispatchPlan.size());
        result.put("totalPlannedCapacityKg", round(workHoursDispatch
                ? totalRouteCapacity(routes) : totalPlannedCapacity(dispatchPlan)));
        result.put("routes", routes);
        result.put("unassignedPoints", pointViews(unassigned));
        traceService.finish(trace, String.valueOf(result.get("status")), System.currentTimeMillis() - startedAt);
        log.info("Multi route optimize finished: routeId={}, unitId={}, status={}, elapsed={}ms, routes={}, assigned={}, unassigned={}, strategy={}, odStats={}, refineStats={}, displayStats={}",
                routeId, unitId, result.get("status"), System.currentTimeMillis() - startedAt,
                routes.size(), result.get("assignedPointCount"), unassigned.size(), planningStrategy, distanceContext.summary(), refineContext.summary(), displayContext.summary());
        return result;
    }

    private void assertNotCancelled(MultiRouteTask task) {
        if (task != null && (task.cancelled || Thread.currentThread().isInterrupted())) {
            throw new CancellationException("多路线任务已取消");
        }
    }

    /** Empty insertion backbone uses only configured anchors and vehicle, never timed collection points. */
    public Map<String, Object> jointEmptyBackbone(Map<String, Object> request) {
        if (!hasAnchorCoordinate(request,"start") || !hasAnchorCoordinate(request,"end"))
            throw new IllegalArgumentException("全部点有时间窗时必须配置起终点坐标");
        List<RoutePoint> empty = Collections.emptyList();
        RoutePoint start = anchorPoint(request,empty,"start",-1L,"拆分起点");
        RoutePoint end = anchorPoint(request,empty,"end",-2L,"拆分终点");
        double rated=defaultedRatedCapacityKg(request);
        List<DispatchTrip> trips=buildDispatchPlan(request,start,end,rated,maxCapacityKg(request,rated),targetLoadRate(request));
        if(trips.isEmpty()) throw new IllegalArgumentException("没有配置车辆趟次");
        DispatchTrip trip=trips.get(0);
        DistanceContext direct=new DistanceContext(false,false);
        Map<String,Object> result=new LinkedHashMap<>();
        result.put("routes",new ArrayList<>(Arrays.asList(multiRouteView(1,Arrays.asList(trip.start,trip.end),request,trip,direct,direct,false))));
        result.put("unassignedPointCount",0);
        return result;
    }

    public Map<String, Object> routeSegmentsPreview(Map<String, Object> request) {
        Object pointsValue = request.get("points");
        if (!(pointsValue instanceof List)) {
            throw new IllegalArgumentException("points is required");
        }
        boolean displayRoadPath = displayRoadPath(request, false);
        @SuppressWarnings("unchecked")
        List<Map<String, Object>> rows = (List<Map<String, Object>>) pointsValue;
        List<RoutePoint> points = toRoutePoints(rows);
        DistanceContext context = new DistanceContext(displayRoadPath, false);
        context.preload(points);
        SpeedProfile profile = speedProfile(request);
        List<Map<String, Object>> segments = segmentViews(points, profile, context);
        List<Map<String, Object>> speedRows = maps(request.get("speedContextPoints"));
        List<RoutePoint> speedPoints = speedRows.isEmpty() ? points : toRoutePoints(speedRows);
        // A two-point OD request is not itself a complete trip. Use actual roles
        // for terminal classification and the full trip point set for density.
        for (int i = 0; i < segments.size(); i++) {
            boolean explicitRoles = rows.get(i).containsKey("role") || rows.get(i + 1).containsKey("role");
            if (speedRows.isEmpty() && (points.size() != 2 || !explicitRoles)) continue;
            boolean terminal = "START".equals(rows.get(i).get("role")) || "END".equals(rows.get(i + 1).get("role"));
            double distance = toDouble(segments.get(i).get("distance"));
            SpeedDecision speed = profile.forEdge(speedPoints, points.get(i), points.get(i + 1), terminal, distance);
            segments.get(i).put("durationMinutes", round(minutes(distance, speed.kmh)));
            segments.get(i).put("speedKmh", round(speed.kmh));
            segments.get(i).put("speedClass", speed.speedClass);
            segments.get(i).put("speedReason", speed.reason);
        }
        Map<String, Object> result = new HashMap<String, Object>();
        result.put("displayMode", displayRoadPath ? "ROAD" : "DIRECT");
        result.put("segments", segments);
        result.put("distance", round(sumSegmentDistance(segments)));
        result.put("durationMinutes", round(sumSegmentDuration(segments)));
        result.put("pathSource", displayRoadPath ? "OD_OR_BAIDU" : "DIRECT");
        result.put("stats", context.summary());
        return result;
    }

    public Map<String, Object> exactRouteOrder(Map<String, Object> request) {
        List<Map<String, Object>> rows = maps(request.get("points"));
        if (rows.size() < 2) throw new IllegalArgumentException("路线缺少起终点");
        Object rangeValue = request.get("reorderRange");
        Map<?, ?> range = rangeValue instanceof Map ? (Map<?, ?>) rangeValue : Collections.emptyMap();
        boolean partial = request.containsKey("reorderRange");
        Integer start = partial ? toInteger(range.get("startIndex")) : Integer.valueOf(1);
        Integer rangeEnd = partial ? toInteger(range.get("endIndex")) : Integer.valueOf(rows.size() - 1);
        if (partial && (start == null || rangeEnd == null || start < 1 || rangeEnd >= rows.size()
                || rangeEnd - start < 2 || rangeEnd - start > 10)) {
            throw new IllegalArgumentException("分段全排列需要固定终点和其前方连续2至10个收运点");
        }
        boolean[] fixed = new boolean[rows.size()];
        int movable = 0;
        Set<String> tokens = new HashSet<>();
        for (int i = 0; i < rows.size(); i++) {
            Map<String, Object> row = rows.get(i);
            Object token = row.get("manualToken");
            if (!(token instanceof String) || ((String) token).isEmpty() || !tokens.add((String) token)) {
                throw new IllegalArgumentException("点位出现标识缺失或重复");
            }
            boolean inRange = i >= start && i < rangeEnd;
            boolean anchor = fixedAdjustmentAnchor(row);
            if (partial && inRange && anchor) throw new IllegalArgumentException("分段全排列不能跨越固定锚点");
            fixed[i] = !inRange || anchor;
            if (!fixed[i]) movable++;
        }
        if (movable > 10) throw new IllegalArgumentException("当前趟次有" + movable + "个可排序收运点，全排列最多支持10个");
        List<RoutePoint> points = toRoutePoints(rows);
        for (RoutePoint point : points) {
            if (!point.hasCoordinate() || !Double.isFinite(point.getLongitude()) || !Double.isFinite(point.getLatitude())) {
                throw new IllegalArgumentException("点位坐标缺失或无效");
            }
        }
        Map<String, Map<String, Object>> acceptedEdges = exactAcceptedEdges(request, rows);
        DistanceContext context = new DistanceContext(true, true);
        context.preload(points);
        double[][] distances = new double[points.size()][points.size()];
        double[][] travel = new double[points.size()][points.size()];
        SpeedProfile profile = speedProfile(request);
        int begin = 0;
        for (int end = 1; end < points.size(); end++) {
            if (!fixed[end]) continue;
            for (int from = begin; from < end; from++) {
                for (int to = begin + 1; to <= end; to++) {
                    if (from != to && !(from == begin && to == end && end > begin + 1)) {
                        Map<String, Object> accepted = acceptedEdges.get(exactEdgeKey(rows.get(from), rows.get(to)));
                        double distance = accepted == null ? adjustmentDistance(context, points.get(from), points.get(to)) : toDouble(accepted.get("distance"));
                        distances[from][to] = distance;
                        SpeedDecision speed = profile.forEdge(points, points.get(from), points.get(to),
                                from == 0 || to == points.size() - 1, distance);
                        travel[from][to] = accepted == null ? round(minutes(distance, speed.kmh)) : toDouble(accepted.get("durationMinutes"));
                    }
                }
            }
            begin = end;
        }
        ExactRouteOptimizer.Timing timing = exactRouteTiming(request, rows, points, travel);
        ExactRouteOptimizer.Result best = new ExactRouteOptimizer().optimize(distances, fixed, timing);
        int[] order = best.getOrder();
        Map<String, Object> result = exactCandidate(order, rows, points, context, profile, acceptedEdges);
        result.put("acceptedRoadEdgesApplied", !acceptedEdges.isEmpty());
        result.put("evaluated", best.getEvaluated());
        result.put("distance", best.getDistance());
        result.put("originalSegments", exactSegments(points, rows, profile, context, acceptedEdges));
        int[] feasible = best.getFeasibleOrder();
        result.put("timeWindowCandidate", feasible == null ? null : exactCandidate(feasible, rows, points, context, profile, acceptedEdges));
        return result;
    }

    private Map<String, Object> exactCandidate(int[] order, List<Map<String, Object>> rows, List<RoutePoint> points,
                                               DistanceContext context, SpeedProfile profile, Map<String, Map<String, Object>> acceptedEdges) {
        List<Map<String, Object>> reordered = new ArrayList<>();
        List<RoutePoint> adjusted = new ArrayList<>();
        for (int index : order) {
            Map<String, Object> row = new LinkedHashMap<>(rows.get(index));
            row.put("order", reordered.size() + 1);
            row.put("orderNum", reordered.size() + 1);
            reordered.add(row);
            adjusted.add(points.get(index));
        }
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("points", reordered);
        result.put("adjustedSegments", exactSegments(adjusted, reordered, profile, context, acceptedEdges));
        return result;
    }

    private String exactEdgeKey(Map<String, Object> from, Map<String, Object> to) {
        String token = String.valueOf(from.get("manualToken"));
        return token.length() + ":" + token + String.valueOf(to.get("manualToken"));
    }

    private Map<String, Map<String, Object>> exactAcceptedEdges(Map<String, Object> request, List<Map<String, Object>> rows) {
        Set<String> tokens = new HashSet<>();
        for (Map<String, Object> row : rows) tokens.add(String.valueOf(row.get("manualToken")));
        Map<String, Map<String, Object>> result = new HashMap<>();
        for (Map<String, Object> edge : maps(request.get("acceptedRoadEdges"))) {
            String from = String.valueOf(edge.get("fromManualToken")), to = String.valueOf(edge.get("toManualToken"));
            List<Map<String, Object>> segments = maps(Collections.singletonList(edge.get("segment")));
            if (!tokens.contains(from) || !tokens.contains(to) || segments.isEmpty()) throw new IllegalArgumentException("已确认道路的点位标识无效");
            Map<String, Object> segment = segments.get(0);
            Double distance = toDouble(segment.get("distance")), duration = toDouble(segment.get("durationMinutes"));
            String source = String.valueOf(segment.get("pathSource"));
            if (distance == null || duration == null || !Double.isFinite(distance) || !Double.isFinite(duration) || distance < 0 || duration < 0
                    || !Arrays.asList("OD_CACHE", "OD_PRELOAD", "BAIDU_ONLINE", "SAME_POINT").contains(source)
                    || maps(segment.get("path")).size() < 2) throw new IllegalArgumentException("已确认道路里程或耗时无效");
            for (Map<String, Object> coordinate : maps(segment.get("path"))) {
                Double longitude = toDouble(coordinate.get("longitude")), latitude = toDouble(coordinate.get("latitude"));
                if (longitude == null || latitude == null || !Double.isFinite(longitude) || !Double.isFinite(latitude)) throw new IllegalArgumentException("已确认道路坐标无效");
            }
            String key = from.length() + ":" + from + to;
            if (result.put(key, segment) != null) throw new IllegalArgumentException("已确认道路重复");
        }
        return result;
    }

    private List<Map<String, Object>> exactSegments(List<RoutePoint> points, List<Map<String, Object>> rows, SpeedProfile profile,
            DistanceContext context, Map<String, Map<String, Object>> acceptedEdges) {
        List<Map<String, Object>> segments = segmentViews(points, profile, context, true);
        for (int i = 0; i < segments.size(); i++) {
            Map<String, Object> accepted = acceptedEdges.get(exactEdgeKey(rows.get(i), rows.get(i + 1)));
            if (accepted != null) {
                Map<String, Object> segment = new LinkedHashMap<>(accepted);
                segment.put("order", i + 1);
                segments.set(i, segment);
            }
        }
        return segments;
    }

    private ExactRouteOptimizer.Timing exactRouteTiming(Map<String, Object> request, List<Map<String, Object>> rows,
                                                       List<RoutePoint> points, double[][] travel) {
        Double start = toDouble(request.get("tripStartMinutes"));
        if (start == null) return null;
        if (!Double.isFinite(start) || start < 0D) throw new IllegalArgumentException("趟次出发时间无效");
        boolean checkDeparture = Boolean.TRUE.equals(request.get("checkDeparture"));
        double[] operation = new double[points.size()];
        DoublePredicate[] allowedArrival = new DoublePredicate[points.size()];
        for (int i = 0; i < points.size(); i++) {
            operation[i] = exactOperationMinutes(rows.get(i));
            allowedArrival[i] = exactWindowCheck(rows.get(i), points.get(i), operation[i], checkDeparture);
        }
        List<Map<String, Object>> downstream = maps(request.get("downstreamWindows"));
        List<RoutePoint> downstreamPoints = toRoutePoints(downstream);
        List<DoublePredicate> finishChecks = new ArrayList<>();
        for (int i = 0; i < downstream.size(); i++) {
            Map<String, Object> row = downstream.get(i);
            Double offset = toDouble(row.get("arrivalOffsetMinutes"));
            if (offset == null || !Double.isFinite(offset) || offset < 0D) throw new IllegalArgumentException("后续趟次时间偏移无效");
            DoublePredicate allowed = exactWindowCheck(row, downstreamPoints.get(i), exactOperationMinutes(row), checkDeparture);
            if (allowed != null) finishChecks.add(finish -> allowed.test(finish + offset));
        }
        return new ExactRouteOptimizer.Timing(travel, operation, start, allowedArrival, finish -> {
            for (DoublePredicate check : finishChecks) if (!check.test(finish)) return false;
            return true;
        });
    }

    private double exactOperationMinutes(Map<String, Object> row) {
        Double operation = toDouble(row.get("operationDurationMinutes"));
        if (operation == null || !Double.isFinite(operation) || operation < 0D) throw new IllegalArgumentException("点位作业时间缺失或无效");
        return operation;
    }

    private DoublePredicate exactWindowCheck(Map<String, Object> row, RoutePoint point, double operation, boolean checkDeparture) {
        if (!"MIDDLE".equals(row.get("role")) || Boolean.TRUE.equals(row.get("scheduleSkipped"))) return null;
        if (point.getAllowTimeBeginMinutes() == null && point.getAllowTimeEndMinutes() == null
                && (point.getBarredTimeBeginMinutes() == null || point.getBarredTimeEndMinutes() == null)) return null;
        return arrival -> exactEntryAllowed(point, arrival) && (!checkDeparture || exactEntryAllowed(point, arrival + operation));
    }

    private boolean exactEntryAllowed(RoutePoint point, double minutes) {
        int clock = (int) Math.floorMod(Math.round(minutes), 1440L);
        return FacilityTimeWindow.allowsEntry(point, clock);
    }

    /** One greedy reinsertion pass, using a single OD context; not a multi-round route search. */
    public Map<String,Object> adjustSelectedOnce(Map<String,Object> request) {
        List<Map<String,Object>> routes=maps(request.get("routes"));
        if(routes.isEmpty() || !(request.get("selectedTokens") instanceof List)) throw new IllegalArgumentException("需要路线和所选点");
        Set<String> selected=new HashSet<>();for(Object token:(List<?>)request.get("selectedTokens"))selected.add(String.valueOf(token));
        if(selected.isEmpty())throw new IllegalArgumentException("请先勾选收运点");
        Set<String> seen=new HashSet<>(),allowed=new HashSet<>();
        List<RoutePoint> pool=new ArrayList<>();
        for(Map<String,Object> route:routes) {
            List<Map<String,Object>> rows=maps(route.get("points"));
            if(rows.size()<2)throw new IllegalArgumentException("路线缺少起终点");
            for(int i=0;i<rows.size();i++) {
                Map<String,Object> row=rows.get(i);String token=String.valueOf(row.get("manualToken"));
                if(row.get("manualToken")==null || !seen.add(token))throw new IllegalArgumentException("点位出现标识缺失或重复");
                if(i>0 && i<rows.size()-1 && !fixedAdjustmentAnchor(row))allowed.add(token);
            }
            List<RoutePoint> parsed=toRoutePoints(rows);for(RoutePoint point:parsed)if(!point.hasCoordinate() || !Double.isFinite(point.getLongitude()) || !Double.isFinite(point.getLatitude()))throw new IllegalArgumentException("点位坐标缺失或无效");
            pool.addAll(parsed);
        }
        if(!allowed.containsAll(selected))throw new IllegalArgumentException("所选点包含固定锚点或无效点");
        DistanceContext context=new DistanceContext(true,true);context.preload(pool);
        List<Map<String,Object>> output=new ArrayList<>(),beforeRoads=new ArrayList<>(),afterRoads=new ArrayList<>();
        for(Map<String,Object> route:routes) {
            List<Map<String,Object>> rows=maps(route.get("points"));List<RoutePoint> parsed=toRoutePoints(rows);
            Map<RoutePoint,Map<String,Object>> identities=new java.util.IdentityHashMap<>();
            for(int i=0;i<parsed.size();i++)identities.put(parsed.get(i),rows.get(i));
            List<RoutePoint> adjusted=new ArrayList<>();int begin=0;
            while(begin<parsed.size()-1) {
                int end=begin+1;while(end<parsed.size()-1 && !fixedAdjustmentAnchor(rows.get(end)))end++;
                List<RoutePoint> block=new ArrayList<>(),moving=new ArrayList<>();block.add(parsed.get(begin));
                for(int i=begin+1;i<end;i++)(selected.contains(String.valueOf(rows.get(i).get("manualToken")))?moving:block).add(parsed.get(i));
                block.add(parsed.get(end));
                while(!moving.isEmpty()) {
                    double best=Double.POSITIVE_INFINITY;int bestPoint=0,bestSlot=1;
                    for(int p=0;p<moving.size();p++)for(int at=1;at<block.size();at++) {
                        RoutePoint a=block.get(at-1),b=block.get(at),point=moving.get(p);
                        double increase=adjustmentDistance(context,a,point)+adjustmentDistance(context,point,b)-adjustmentDistance(context,a,b);
                        if(increase<best){best=increase;bestPoint=p;bestSlot=at;}
                    }
                    block.add(bestSlot,moving.remove(bestPoint));
                }
                if(adjusted.isEmpty())adjusted.add(block.get(0));adjusted.addAll(block.subList(1,block.size()));begin=end;
            }
            List<Map<String,Object>> reordered=new ArrayList<>();
            for(RoutePoint point:adjusted){Map<String,Object> row=new LinkedHashMap<>(identities.get(point));row.put("order",reordered.size()+1);row.put("orderNum",reordered.size()+1);reordered.add(row);}
            Map<String,Object> out=new LinkedHashMap<>(route);out.put("points",reordered);output.add(out);
            Map<String,Object> before=new LinkedHashMap<>();before.put("points",rows);before.put("segments",segmentViews(parsed,speedProfile(request),context,true));beforeRoads.add(before);
            Map<String,Object> after=new LinkedHashMap<>();after.put("points",reordered);after.put("segments",segmentViews(adjusted,speedProfile(request),context,true));afterRoads.add(after);
        }
        Map<String,Object> response=new LinkedHashMap<>();response.put("routes",output);response.put("originalRoads",beforeRoads);response.put("adjustedRoads",afterRoads);return response;
    }
    /**
     * Optimize the assigned points of each trip, or insert one remaining point into
     * the cheapest eligible gap. The caller owns the draft and its undo history.
     */
    public Map<String, Object> fillAssignedTrips(Map<String, Object> request) {
        List<Map<String, Object>> inputs = maps(request.get("trips"));
        if (inputs.isEmpty()) throw new IllegalArgumentException("请先添加趟次");
        List<Map<String, Object>> pendingRows = maps(Collections.singletonList(request.get("insertPoint")));
        Map<String, Object> pending = pendingRows.isEmpty() ? Collections.emptyMap() : pendingRows.get(0);
        List<List<Map<String, Object>>> originalRows = new ArrayList<>();
        List<List<RoutePoint>> trips = new ArrayList<>();
        List<RoutePoint> pool = new ArrayList<>();
        for (Map<String, Object> input : inputs) {
            List<Map<String, Object>> rows = maps(input.get("points"));
            if (rows.size() < 2 || !"START".equals(rows.get(0).get("role")) || !"END".equals(rows.get(rows.size() - 1).get("role"))) {
                throw new IllegalArgumentException("每趟必须选择起点和终点");
            }
            originalRows.add(rows);
            List<RoutePoint> parsed = toRoutePoints(rows);
            trips.add(parsed);
            if (pending.isEmpty() || Boolean.TRUE.equals(input.get("acceptsInsertions"))) pool.addAll(parsed);
        }
        RoutePoint inserted = null;
        if (!pending.isEmpty()) {
            if (pool.isEmpty()) throw new IllegalArgumentException("请至少选一趟接收剩余点");
            inserted = toRoutePoints(Collections.singletonList(pending)).get(0);
            pool.add(inserted);
        }
        for (RoutePoint point : pool) {
            if (!point.hasCoordinate() || !Double.isFinite(point.getLongitude()) || !Double.isFinite(point.getLatitude())
                    || Math.abs(point.getLongitude()) > 180 || Math.abs(point.getLatitude()) > 90) {
                throw new IllegalArgumentException("点位坐标缺失或无效：" + point.getFacilityName());
            }
        }
        DistanceContext context = new DistanceContext(true, true);
        context.preload(pool);
        SpeedProfile speed = speedProfile(request);
        List<Map<String, Object>> routes = new ArrayList<>();
        Map<String, Object> response = new LinkedHashMap<>();
        if (inserted == null) {
            for (int i = 0; i < trips.size(); i++) {
                List<RoutePoint> backbone = new ArrayList<>();
                List<RoutePoint> unplaced = new ArrayList<>();
                List<RoutePoint> points = trips.get(i);
                Map<RoutePoint, Map<String, Object>> metadata = assignedTripMetadata(points, originalRows.get(i));
                for (RoutePoint point : points) {
                    ("MIDDLE".equals(metadata.get(point).get("role")) ? unplaced : backbone).add(point);
                }
                while (!unplaced.isEmpty()) {
                    double bestIncrease = Double.POSITIVE_INFINITY;
                    int bestPoint = 0, bestSlot = 1;
                    for (int p = 0; p < unplaced.size(); p++) {
                        for (int slot = 1; slot < backbone.size(); slot++) {
                            double increase = assignedTripIncrease(context, backbone, slot, unplaced.get(p));
                            if (increase < bestIncrease) {
                                bestIncrease = increase;
                                bestPoint = p;
                                bestSlot = slot;
                            }
                        }
                    }
                    backbone.add(bestSlot, unplaced.remove(bestPoint));
                }
                routes.add(assignedTripResult(backbone, metadata, request, speed, context));
            }
        } else {
            double bestIncrease = Double.POSITIVE_INFINITY;
            int bestTrip = -1, bestSlot = 1;
            for (int i = 0; i < trips.size(); i++) {
                if (!Boolean.TRUE.equals(inputs.get(i).get("acceptsInsertions"))) continue;
                List<RoutePoint> points = trips.get(i);
                for (int slot = 1; slot < points.size(); slot++) {
                    double increase = assignedTripIncrease(context, points, slot, inserted);
                    if (increase < bestIncrease) {
                        bestIncrease = increase;
                        bestTrip = i;
                        bestSlot = slot;
                    }
                }
            }
            List<RoutePoint> points = trips.get(bestTrip);
            Map<RoutePoint, Map<String, Object>> metadata = assignedTripMetadata(points, originalRows.get(bestTrip));
            metadata.put(inserted, pending);
            points.add(bestSlot, inserted);
            routes.add(assignedTripResult(points, metadata, request, speed, context));
            response.put("tripIndex", bestTrip);
            response.put("increaseMeters", round(bestIncrease));
        }
        response.put("routes", routes);
        return response;
    }

    private double assignedTripIncrease(DistanceContext context, List<RoutePoint> points, int slot, RoutePoint inserted) {
        RoutePoint from = points.get(slot - 1);
        RoutePoint to = points.get(slot);
        return adjustmentDistance(context, from, inserted) + adjustmentDistance(context, inserted, to)
                - adjustmentDistance(context, from, to);
    }

    private Map<RoutePoint, Map<String, Object>> assignedTripMetadata(List<RoutePoint> points, List<Map<String, Object>> rows) {
        Map<RoutePoint, Map<String, Object>> metadata = new java.util.IdentityHashMap<>();
        for (int i = 0; i < points.size(); i++) metadata.put(points.get(i), rows.get(i));
        return metadata;
    }

    private Map<String, Object> assignedTripResult(List<RoutePoint> points, Map<RoutePoint, Map<String, Object>> metadata,
                                                   Map<String, Object> request, SpeedProfile speed, DistanceContext context) {
        List<Map<String, Object>> rows = new ArrayList<>();
        for (RoutePoint point : points) {
            Map<String, Object> row = new LinkedHashMap<>(metadata.get(point));
            String role = String.valueOf(row.get("role"));
            double operation = "END".equals(role) && Boolean.TRUE.equals(row.get("unload"))
                    ? terminalUnloadDuration(request) : operationDuration(point, request, !"MIDDLE".equals(role));
            row.put("order", rows.size() + 1);
            row.put("orderNum", rows.size() + 1);
            row.put("operationDurationMinutes", round(operation));
            rows.add(row);
        }
        List<Map<String, Object>> segments = segmentViews(points, speed, context, true);
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("points", rows);
        result.put("segments", segments);
        return result;
    }

    private boolean fixedAdjustmentAnchor(Map<String,Object> point) { return "ANCHOR".equals(point.get("weightSource")) || "START".equals(point.get("role")) || "END".equals(point.get("role")); }
    private double adjustmentDistance(DistanceContext context,RoutePoint a,RoutePoint b) { return sameJointCoordinate(a,b)?0D:context.distance(a,b); }

    /** Materialize each directed OD once; exhaustive candidates use only this request-local matrix. */
    public java.util.function.Function<List<Map<String, Object>>, Map<String, Object>> prepareJointRoads(
            Map<String, Object> request, List<Map<String, Object>> rows, Runnable checkCancelled) {
        return prepareJointRoads(request,rows,checkCancelled,progress -> {});
    }

    public java.util.function.Function<List<Map<String, Object>>, Map<String, Object>> prepareJointRoads(
            Map<String, Object> request, List<Map<String, Object>> rows, Runnable checkCancelled,
            java.util.function.Consumer<Map<String,Object>> progress) {
        List<RoutePoint> pool = toRoutePoints(rows);
        Set<String> seen = new HashSet<>();
        pool.removeIf(point -> !seen.add(point.getFacilityId()+"@"+point.getLongitude()+","+point.getLatitude()));
        long total=0,completed=0,cached=0,online=0;
        for(RoutePoint from:pool) for(RoutePoint to:pool) if(!sameJointCoordinate(from,to)) total++;
        Map<String,Object> state=new LinkedHashMap<>();
        state.put("total",total);state.put("completed",0L);state.put("cached",0L);state.put("online",0L);
        state.put("state","PRELOAD");state.put("currentPair","");progress.accept(new LinkedHashMap<>(state));
        DistanceContext context = new DistanceContext(true, false);
        checkCancelled.run();
        context.preload(pool);
        for (RoutePoint from : pool) for (RoutePoint to : pool) {
            checkCancelled.run();
            if (sameJointCoordinate(from, to)) continue;
            state.put("state","RESOLVING");
            state.put("currentPair",from.getFacilityName()+" → "+to.getFacilityName());
            progress.accept(new LinkedHashMap<>(state));
            RouteMapPathService.ResolvedPath path = context.resolvePath(from, to);
            if (!isRoadResolvedPath(path) || path.getPath().size() < 2 || path.getDistanceMeters() == null)
                throw new IllegalStateException("联合规划道路矩阵不完整，不使用直线回退");
            completed++;
            if(path.getSource().startsWith("OD_")) cached++;
            if("BAIDU_ONLINE".equals(path.getSource())) online++;
            state.put("completed",completed);state.put("cached",cached);state.put("online",online);
            state.put("state","RESOLVED");progress.accept(new LinkedHashMap<>(state));
        }
        state.put("state","READY");state.put("currentPair","");progress.accept(new LinkedHashMap<>(state));
        SpeedProfile profile = speedProfile(request);
        return points -> {
            checkCancelled.run();
            List<RoutePoint> parsed = toRoutePoints(points);
            List<Map<String, Object>> segments = new ArrayList<>();
            for (int i = 0; i < parsed.size() - 1; i++) {
                RoutePoint from = parsed.get(i), to = parsed.get(i + 1);
                Map<String, Object> segment = new HashMap<>();
                boolean same = sameJointCoordinate(from, to);
                RouteMapPathService.ResolvedPath path = same ? null : context.resolvePath(from, to);
                double distance = same ? 0D : path.getDistanceMeters();
                SpeedDecision speed = profile.forSegment(parsed, i, distance);
                segment.put("order", i + 1); segment.put("fromFacilityId", from.getFacilityId()); segment.put("toFacilityId", to.getFacilityId());
                segment.put("distance", round(distance)); segment.put("durationMinutes", round(minutes(distance, speed.kmh)));
                segment.put("speedKmh", speed.kmh); segment.put("speedClass", speed.speedClass); segment.put("speedReason", speed.reason);
                segment.put("durationSource", "SEGMENT_SPEED_ESTIMATE");
                segment.put("pathSource", same ? "SAME_POINT" : path.getSource());
                segment.put("path", same ? java.util.Arrays.asList(coordinate(from), coordinate(to)) : path.getPath());
                segments.add(segment);
            }
            Map<String, Object> road = new HashMap<>();
            road.put("segments", segments); road.put("distance", round(sumSegmentDistance(segments)));
            road.put("durationMinutes", round(sumSegmentDuration(segments)));
            return road;
        };
    }

    private boolean sameJointCoordinate(RoutePoint from, RoutePoint to) {
        return from.hasCoordinate() && to.hasCoordinate() && from.getLongitude().equals(to.getLongitude()) && from.getLatitude().equals(to.getLatitude());
    }

    public List<Map<String, Object>> jointCollectionPoints(Map<String, Object> request, List<Map<String, Object>> rows) {
        List<RoutePoint> points = toRoutePoints(normalizeInputAnchorIds(PlanningPointFilter.collections(rows), request));
        List<Map<String, Object>> result = new ArrayList<>();
        for (RoutePoint point : points) {
            // pointViews normally treats list endpoints as anchors; wrap each collection occurrence.
            Map<String, Object> view = pointViews(java.util.Arrays.asList(point, point, point), request).get(1);
            result.add(view);
        }
        return result;
    }

    private List<Map<String,Object>> withoutInteriorDisposal(List<Map<String,Object>> rows) {
        List<Map<String,Object>> result=new ArrayList<>();
        for(int i=0;i<rows.size();i++) if(i==0 || i==rows.size()-1 || !PlanningPointFilter.isDisposal(rows.get(i))) result.add(rows.get(i));
        return result;
    }

    private List<Map<String, Object>> normalizeInputAnchorIds(List<Map<String, Object>> rows, Map<String, Object> request) {
        Object densityValue = request.get("garbageDensityKgM3");
        Double density = densityValue == null || String.valueOf(densityValue).trim().isEmpty() ? null : toDouble(densityValue);
        if (densityValue != null && !String.valueOf(densityValue).trim().isEmpty()
                && (density == null || !Double.isFinite(density) || density <= 0)) {
            throw new IllegalArgumentException("垃圾密度必须为大于0的数值，单位kg/m³");
        }
        List<Map<String, Object>> normalized = new ArrayList<Map<String, Object>>();
        for (Map<String, Object> source : rows) {
            Map<String, Object> row = new LinkedHashMap<String, Object>(source);
            if (density != null && !"ANCHOR".equalsIgnoreCase(String.valueOf(row.get("weightSource")))) {
                Double volume = toDouble(row.get("estimatedVolumeLiter"));
                if (volume != null && Double.isFinite(volume) && volume >= 0) {
                    row.put("estimatedWeightKg", round(volume / 1000D * density));
                    row.put("litersPerTon", 1_000_000D / density);
                    row.put("weightSource", "DENSITY_OVERRIDE");
                }
            }
            Long facilityId = toLong(row.get("facilityId"));
            String prefix = facilityId != null && facilityId == -2L ? "end" : (facilityId != null && facilityId == -1L ? "start" : null);
            if (prefix != null) {
                String configuredSourceId = sourceFacilityId(request.get(prefix + "SourceFacilityId"), request.get(prefix + "FacilityId"));
                Long configuredId = numericFacilityId(configuredSourceId);
                if (configuredSourceId != null) {
                    row.put("facilityId", configuredId == null ? -1L : configuredId);
                    row.put("sourceFacilityId", configuredSourceId);
                    String configuredName = textOrDefault(request.get(prefix + "FacilityName"), null);
                    if (configuredName != null) row.put("facilityName", configuredName);
                    Double longitude = toDouble(request.get(prefix + "Longitude"));
                    Double latitude = toDouble(request.get(prefix + "Latitude"));
                    if (longitude != null) row.put("longitude", longitude);
                    if (latitude != null) row.put("latitude", latitude);
                }
            }
            normalized.add(row);
        }
        InsertionEvaluation.fillWeights(normalized, request);
        return normalized;
    }

    private List<RoutePoint> toRoutePoints(List<Map<String, Object>> rows) {
        List<RoutePoint> points = new ArrayList<RoutePoint>();
        for (Map<String, Object> row : rows) {
            points.add(new RoutePoint(
                    numericFacilityId(sourceFacilityId(row.get("sourceFacilityId"), row.get("facilityId"))),
                    sourceFacilityId(row.get("sourceFacilityId"), row.get("facilityId")),
                    row.get("facilityName") == null ? null : String.valueOf(row.get("facilityName")),
                    toDouble(row.get("longitude")),
                    toDouble(row.get("latitude")),
                    toInteger(row.get("orderNum")),
                    toDouble(row.get("estimatedVolumeLiter")),
                    toDouble(row.get("estimatedWeightKg")),
                    row.get("containerInfo") == null ? null : String.valueOf(row.get("containerInfo")),
                    toDouble(row.get("containerCount")),
                    toDouble(row.get("litersPerTon")),
                    row.get("weightSource") == null ? null : String.valueOf(row.get("weightSource"))));
            points.get(points.size() - 1).setTimeWindow(
                    FacilityTimeWindow.parseClockMinutes(row.get("allowTimeBegin")),
                    FacilityTimeWindow.parseClockMinutes(row.get("allowTimeEnd")),
                    FacilityTimeWindow.parseClockMinutes(row.get("barredTimeBegin")),
                    FacilityTimeWindow.parseClockMinutes(row.get("barredTimeEnd")));
        }
        return points;
    }

    private List<RoutePoint> withoutInputAnchors(List<RoutePoint> points) {
        List<RoutePoint> result = new ArrayList<RoutePoint>();
        for (RoutePoint point : points) {
            if (point.getFacilityId() != null && (point.getFacilityId() == -1L || point.getFacilityId() == -2L)) {
                continue;
            }
            if ("ANCHOR".equalsIgnoreCase(point.getWeightSource())) {
                continue;
            }
            result.add(point);
        }
        return result;
    }

    private List<RoutePoint> filterByRequestedFacilities(List<RoutePoint> points, Map<String, Object> request) {
        if (!request.containsKey("facilityIds")) {
            return points;
        }
        Set<Long> facilityIds = toLongSet(request.get("facilityIds"));
        if (facilityIds.isEmpty()) {
            return new ArrayList<RoutePoint>();
        }
        List<RoutePoint> filtered = new ArrayList<RoutePoint>();
        for (RoutePoint point : points) {
            if (point.getFacilityId() != null && facilityIds.contains(point.getFacilityId())) {
                filtered.add(point);
            }
        }
        return filtered;
    }

    private String buildMessage(List<RoutePoint> points, boolean useRoadPath) {
        if (points.isEmpty()) {
            return "该路线没有规划点位，无法生成优化预览。";
        }
        if (points.size() < 3) {
            return "该路线点位不足 3 个，保持原规划顺序。";
        }
        if (useRoadPath) {
            return "已按 OD 缓存/百度补算道路距离执行单路线全路径插入算法；缓存缺失会实时补算，失败后按直线回退。";
        }
        return "已使用单路线全路径插入算法生成优化预览。当前使用点位直线距离，未开启真实道路算路。";
    }

    private List<Long> sequence(List<RoutePoint> points) {
        List<Long> sequence = new ArrayList<Long>();
        for (RoutePoint point : points) {
            sequence.add(point.getFacilityId());
        }
        return sequence;
    }

    private List<Map<String, Object>> pointViews(List<RoutePoint> points) {
        return pointViews(points, null);
    }

    private List<Map<String, Object>> pointViews(List<RoutePoint> points, Map<String, Object> request) {
        List<Map<String, Object>> views = new ArrayList<Map<String, Object>>();
        for (int i = 0; i < points.size(); i++) {
            RoutePoint point = points.get(i);
            Map<String, Object> view = new HashMap<String, Object>();
            view.put("order", i + 1);
            view.put("facilityId", point.getFacilityId());
            view.put("sourceFacilityId", point.getSourceFacilityId());
            view.put("facilityName", point.getFacilityName());
            view.put("longitude", point.getLongitude());
            view.put("latitude", point.getLatitude());
            view.put("originalOrder", point.getOriginalOrder());
            view.put("estimatedVolumeLiter", round(valueOrZero(point.getEstimatedVolumeLiter())));
            view.put("estimatedWeightKg", round(valueOrZero(point.getEstimatedWeightKg())));
            view.put("containerInfo", point.getContainerInfo());
            view.put("containerCount", round(valueOrZero(point.getContainerCount())));
            boolean routeStart = i == 0;
            boolean routeEnd = i == points.size() - 1;
            view.put("operationDurationMinutes", round(routeEnd && request != null ? terminalUnloadDuration(request) : operationDuration(point, request, routeStart)));
            view.put("litersPerTon", point.getLitersPerTon());
            view.put("weightSource", point.getWeightSource());
            view.put("allowTimeBegin", FacilityTimeWindow.format(point.getAllowTimeBeginMinutes()));
            view.put("allowTimeEnd", FacilityTimeWindow.format(point.getAllowTimeEndMinutes()));
            view.put("barredTimeBegin", FacilityTimeWindow.format(point.getBarredTimeBeginMinutes()));
            view.put("barredTimeEnd", FacilityTimeWindow.format(point.getBarredTimeEndMinutes()));
            view.put("role", i == 0 ? "START" : (i == points.size() - 1 ? "END" : "MIDDLE"));
            views.add(view);
        }
        return views;
    }

    private List<RoutePoint> buildCapacityRoute(RoutePoint start, RoutePoint end, List<RoutePoint> remaining,
                                                double targetLoadWeightKg, double maxCapacityKg,
                                                Map<String, Object> request, double timeBudgetMinutes,
                                                MatrixDistanceContext distanceCalculator,
                                                RouteOptimizeTraceService.TraceHandle trace, int routeNo, DispatchTrip trip) {
        List<RoutePoint> route = new ArrayList<RoutePoint>();
        route.add(start);
        route.add(end);
        List<RoutePoint> available = new ArrayList<RoutePoint>(remaining);
        double load = 0D;

        final boolean weighted = InsertionEvaluation.weighted(request)
                && remaining.stream().anyMatch(point -> point.getEstimatedWeightKg() != null && point.getEstimatedWeightKg() > 0);
        int iteration = 0;
        while (!available.isEmpty()) {
            InsertChoice best = null;
            List<Map<String, Object>> candidateEvaluations = new ArrayList<Map<String, Object>>();
            for (RoutePoint candidate : available) {
                double nextLoad = load + valueOrZero(candidate.getEstimatedWeightKg());
                if (!Boolean.TRUE.equals(request.get("singleUncappedTrip")) && nextLoad > maxCapacityKg && load > 0D) {
                    continue;
                }
                for (int segment = 0; segment < route.size() - 1; segment++) {
                    RoutePoint previous = route.get(segment);
                    RoutePoint next = route.get(segment + 1);
                    double increase = distanceCalculator.distance(previous, candidate)
                            + distanceCalculator.distance(candidate, next)
                            - distanceCalculator.distance(previous, next);
                    if (timeBudgetMinutes > 0D) {
                        route.add(segment + 1, candidate);
                        double projectedMinutes = estimatedRouteDuration(route, request, distanceCalculator);
                        route.remove(segment + 1);
                        if (projectedMinutes > timeBudgetMinutes) {
                            continue;
                        }
                    }
                    Map<String, Object> evaluation = RouteOptimizeTraceService.candidate(candidate.getFacilityId(), candidate.getFacilityName(), segment + 1, increase);
                    evaluation.put("insertionScore", InsertionEvaluation.score(increase, candidate, weighted));
                    evaluation.put("estimatedWeightKg", candidate.getEstimatedWeightKg());
                    candidateEvaluations.add(evaluation);
                    if (best == null || InsertionEvaluation.score(increase, candidate, weighted)
                            < InsertionEvaluation.score(best.increase, best.point, weighted)) {
                        best = new InsertChoice(candidate, segment + 1, increase);
                    }
                }
            }
            if (best == null) {
                break;
            }
            RoutePoint previous = route.get(best.insertIndex - 1);
            RoutePoint next = route.get(best.insertIndex);
            route.add(best.insertIndex, best.point);
            available.remove(best.point);
            load += valueOrZero(best.point.getEstimatedWeightKg());
            iteration++;
            Collections.sort(candidateEvaluations, new Comparator<Map<String, Object>>() {
                @Override public int compare(Map<String, Object> left, Map<String, Object> right) { return Double.compare(((Number) left.get("insertionScore")).doubleValue(), ((Number) right.get("insertionScore")).doubleValue()); }
            });
            List<Map<String, Object>> topCandidates = candidateEvaluations.subList(0, Math.min(5, candidateEvaluations.size()));
            Map<String, Object> selected = new HashMap<String, Object>();
            selected.put("facilityId", best.point.getFacilityId()); selected.put("facilityName", best.point.getFacilityName()); selected.put("insertIndex", best.insertIndex);
            selected.put("previousFacilityId", previous.getFacilityId()); selected.put("previousFacilityName", previous.getFacilityName());
            selected.put("decisionReason", weighted ? "MIN_METERS_PER_KG" : "MIN_INSERTION");
            selected.put("nextFacilityId", next.getFacilityId()); selected.put("nextFacilityName", next.getFacilityName()); selected.put("increaseDistanceMeters", best.increase);
            double traceTotalMinutes = estimatedRouteDuration(route, request, distanceCalculator);
            traceService.step(trace, routeNo, trip.vehicleId, trip.tripNo, iteration, pointViews(route, request), selected, topCandidates, available.size(), available.size() + 1, candidateEvaluations.size(), routeDistance(route, distanceCalculator), traceTotalMinutes, sumOperationDuration(collectedPoints(route), request) + terminalUnloadDuration(request), traceTotalMinutes, load, distanceCalculator.delegate.useRoadPath ? "OD_PRELOAD" : "DIRECT");
            if (!Boolean.TRUE.equals(request.get("singleUncappedTrip")) && targetLoadWeightKg > 0D && load >= targetLoadWeightKg) {
                break;
            }
        }

        return route;
    }

    private double estimatedRouteDuration(List<RoutePoint> route, Map<String, Object> request,
                                           SingleRouteOptimizer.DistanceCalculator distanceCalculator) {
        if (route.size() < 2) {
            return 0D;
        }
        SpeedProfile profile = speedProfile(request);
        double total = 0D;
        for (int i = 0; i < route.size() - 1; i++) {
            double distance = distanceCalculator.distance(route.get(i), route.get(i + 1));
            SpeedDecision speed = profile.forSegment(route, i, distance);
            total += minutes(distance, speed.kmh);
        }
        total += sumOperationDuration(collectedPoints(route), request) + terminalUnloadDuration(request);
        return total;
    }

    private List<RoutePoint> refineRouteWithRoad(List<RoutePoint> route, DistanceContext refineContext, boolean weighted) {
        if (route.size() < 4) {
            return route;
        }
        refineContext.preload(route);
        refineContext.ensureRoadPaths(route);
        RouteOptimizationResult refined = singleRouteOptimizer.optimize(route, refineContext, weighted);
        return refined.getOptimizedPoints();
    }

    private RouteChoice chooseBestEndRoute(DispatchTrip trip, RoutePoint start, List<RoutePoint> endCandidates,
                                           List<RoutePoint> remaining, Map<String, Object> request,
                                           double timeBudgetMinutes, MatrixDistanceContext distanceContext,
                                           RouteOptimizeTraceService.TraceHandle trace, int routeNo) {
        RouteChoice best = null;
        List<RoutePoint> candidates = endCandidates.isEmpty() ? new ArrayList<RoutePoint>() : endCandidates;
        if (candidates.isEmpty()) {
            candidates.add(trip.end);
        }
        for (RoutePoint candidateEnd : candidates) {
            List<RoutePoint> route = buildCapacityRoute(start, candidateEnd, remaining,
                    trip.targetLoadWeightKg, trip.maxCapacityKg, request, timeBudgetMinutes, distanceContext, trace, routeNo, trip);
            double distance = routeDistance(route, distanceContext);
            if (best == null || distance < best.distance) {
                best = new RouteChoice(candidateEnd, route, distance);
            }
        }
        return best;
    }

    private double routeDistance(List<RoutePoint> route, MatrixDistanceContext distanceContext) {
        double total = 0D;
        for (int i = 0; i < route.size() - 1; i++) {
            total += distanceContext.distance(route.get(i), route.get(i + 1));
        }
        return total;
    }
    private List<RoutePoint> collectedPoints(List<RoutePoint> route) {
        if (route.size() <= 2) {
            return new ArrayList<RoutePoint>();
        }
        return new ArrayList<RoutePoint>(route.subList(1, route.size() - 1));
    }

    private List<DispatchTrip> buildDispatchPlan(Map<String, Object> request, RoutePoint defaultStart, RoutePoint defaultEnd,
                                                 double defaultRatedCapacityKg, double defaultMaxCapacityKg,
                                                 double targetLoadRate) {
        List<Map<String, Object>> vehicles = maps(request.get("vehicles"));
        if (!vehicles.isEmpty()) {
            String dispatchMode = dispatchMode(request);
            if ("ROUND_ROBIN".equals(dispatchMode)) {
                return buildRoundRobinDispatchPlan(vehicles, defaultStart, defaultEnd,
                        defaultRatedCapacityKg, defaultMaxCapacityKg, targetLoadRate, maxRoutes(request));
            }
            if ("USER_ORDER_THEN_ROUND_ROBIN".equals(dispatchMode)) {
                return buildUserOrderThenRoundRobinDispatchPlan(vehicles, defaultStart, defaultEnd,
                        defaultRatedCapacityKg, defaultMaxCapacityKg, targetLoadRate, maxRoutes(request));
            }
            if ("WORK_HOURS".equals(dispatchMode)) {
                return buildWorkHoursDispatchPlan(vehicles, defaultStart, defaultEnd,
                        defaultRatedCapacityKg, defaultMaxCapacityKg, targetLoadRate, maxRoutes(request));
            }
            return buildUserOrderDispatchPlan(vehicles, defaultStart, defaultEnd,
                    defaultRatedCapacityKg, defaultMaxCapacityKg, targetLoadRate);
        }

        List<DispatchTrip> plan = new ArrayList<DispatchTrip>();
        int maxRoutes = maxRoutes(request);
        for (int routeNo = 1; routeNo <= maxRoutes; routeNo++) {
            RoutePoint start = routeNo == 1 ? defaultStart : defaultEnd;
            plan.add(new DispatchTrip(1, "legacy", "默认车辆", "", routeNo,
                    defaultRatedCapacityKg, defaultMaxCapacityKg, defaultRatedCapacityKg * targetLoadRate,
                    start, defaultEnd));
        }
        return plan;
    }

    private List<DispatchTrip> buildUserOrderDispatchPlan(List<Map<String, Object>> vehicles, RoutePoint defaultStart,
                                                          RoutePoint defaultEnd, double defaultRatedCapacityKg,
                                                          double defaultMaxCapacityKg, double targetLoadRate) {
        List<DispatchTrip> plan = new ArrayList<DispatchTrip>();
        int vehicleIndex = 1;
        for (Map<String, Object> vehicle : vehicles) {
            VehiclePlan vehiclePlan = vehiclePlan(vehicle, vehicleIndex, defaultStart, defaultEnd,
                    defaultRatedCapacityKg, defaultMaxCapacityKg, targetLoadRate);
            for (int tripNo = 1; tripNo <= vehiclePlan.tripCount; tripNo++) {
                plan.add(dispatchTrip(vehiclePlan, tripNo));
            }
            vehicleIndex++;
        }
        return plan;
    }

    private List<DispatchTrip> buildWorkHoursDispatchPlan(List<Map<String, Object>> vehicles, RoutePoint defaultStart,
                                                            RoutePoint defaultEnd, double defaultRatedCapacityKg,
                                                            double defaultMaxCapacityKg, double targetLoadRate,
                                                            int maxRoutes) {
        List<DispatchTrip> plan = new ArrayList<DispatchTrip>();
        int vehicleIndex = 1;
        for (Map<String, Object> vehicle : vehicles) {
            VehiclePlan vehiclePlan = vehiclePlan(vehicle, vehicleIndex, defaultStart, defaultEnd,
                    defaultRatedCapacityKg, defaultMaxCapacityKg, targetLoadRate);
            for (int tripNo = 1; tripNo <= maxRoutes; tripNo++) {
                plan.add(dispatchTrip(vehiclePlan, tripNo));
            }
            vehicleIndex++;
        }
        return plan;
    }

    private List<DispatchTrip> buildRoundRobinDispatchPlan(List<Map<String, Object>> vehicles, RoutePoint defaultStart,
                                                           RoutePoint defaultEnd, double defaultRatedCapacityKg,
                                                           double defaultMaxCapacityKg, double targetLoadRate,
                                                           int maxRoutes) {
        List<VehiclePlan> vehiclePlans = sortedVehiclePlans(vehicles, defaultStart, defaultEnd,
                defaultRatedCapacityKg, defaultMaxCapacityKg, targetLoadRate);
        return appendRoundRobinTrips(new ArrayList<DispatchTrip>(), vehiclePlans, new HashMap<String, Integer>(), maxRoutes);
    }

    private List<DispatchTrip> buildUserOrderThenRoundRobinDispatchPlan(List<Map<String, Object>> vehicles, RoutePoint defaultStart,
                                                                       RoutePoint defaultEnd, double defaultRatedCapacityKg,
                                                                       double defaultMaxCapacityKg, double targetLoadRate,
                                                                       int maxRoutes) {
        List<DispatchTrip> plan = buildUserOrderDispatchPlan(vehicles, defaultStart, defaultEnd,
                defaultRatedCapacityKg, defaultMaxCapacityKg, targetLoadRate);
        if (plan.size() >= maxRoutes) {
            return plan.subList(0, maxRoutes);
        }
        Map<String, Integer> tripCounts = new HashMap<String, Integer>();
        for (DispatchTrip trip : plan) {
            Integer count = tripCounts.get(trip.vehicleId);
            tripCounts.put(trip.vehicleId, count == null ? 1 : count + 1);
        }
        List<VehiclePlan> vehiclePlans = sortedVehiclePlans(vehicles, defaultStart, defaultEnd,
                defaultRatedCapacityKg, defaultMaxCapacityKg, targetLoadRate);
        return appendRoundRobinTrips(plan, vehiclePlans, tripCounts, maxRoutes);
    }

    private List<VehiclePlan> sortedVehiclePlans(List<Map<String, Object>> vehicles, RoutePoint defaultStart,
                                                 RoutePoint defaultEnd, double defaultRatedCapacityKg,
                                                 double defaultMaxCapacityKg, double targetLoadRate) {
        List<VehiclePlan> vehiclePlans = new ArrayList<VehiclePlan>();
        int vehicleIndex = 1;
        for (Map<String, Object> vehicle : vehicles) {
            vehiclePlans.add(vehiclePlan(vehicle, vehicleIndex, defaultStart, defaultEnd,
                    defaultRatedCapacityKg, defaultMaxCapacityKg, targetLoadRate));
            vehicleIndex++;
        }
        Collections.sort(vehiclePlans, new Comparator<VehiclePlan>() {
            public int compare(VehiclePlan a, VehiclePlan b) {
                int rated = Double.compare(b.ratedCapacityKg, a.ratedCapacityKg);
                return rated != 0 ? rated : Integer.compare(a.vehicleIndex, b.vehicleIndex);
            }
        });
        return vehiclePlans;
    }

    private List<DispatchTrip> appendRoundRobinTrips(List<DispatchTrip> plan, List<VehiclePlan> vehiclePlans,
                                                     Map<String, Integer> tripCounts, int maxRoutes) {
        if (vehiclePlans.isEmpty()) {
            return plan;
        }
        while (plan.size() < maxRoutes) {
            for (VehiclePlan vehiclePlan : vehiclePlans) {
                if (plan.size() >= maxRoutes) {
                    break;
                }
                Integer count = tripCounts.get(vehiclePlan.vehicleId);
                int tripNo = count == null ? 1 : count + 1;
                plan.add(dispatchTrip(vehiclePlan, tripNo));
                tripCounts.put(vehiclePlan.vehicleId, tripNo);
            }
        }
        return plan;
    }

    private VehiclePlan vehiclePlan(Map<String, Object> vehicle, int vehicleIndex, RoutePoint defaultStart,
                                    RoutePoint defaultEnd, double defaultRatedCapacityKg,
                                    double defaultMaxCapacityKg, double targetLoadRate) {
        double rated = positiveOrDefault(toDouble(vehicle.get("ratedCapacityKg")), defaultRatedCapacityKg);
        double max = positiveOrDefault(toDouble(vehicle.get("maxCapacityKg")), Math.max(rated, defaultMaxCapacityKg));
        int tripCount = positiveOrDefault(toInteger(vehicle.get("tripCount")), 1);
        RoutePoint start = anchorPointFromVehicle(vehicle, "start", defaultStart);
        RoutePoint end = anchorPointFromVehicle(vehicle, "end", defaultEnd);
        return new VehiclePlan(
                vehicleIndex,
                textOrDefault(vehicle.get("vehicleId"), "vehicle-" + vehicleIndex),
                textOrDefault(vehicle.get("vehicleName"), "车辆" + vehicleIndex),
                textOrDefault(vehicle.get("vehicleType"), ""),
                tripCount,
                rated,
                max,
                rated * targetLoadRate,
                start,
                end);
    }

    private DispatchTrip dispatchTrip(VehiclePlan vehiclePlan, int tripNo) {
        RoutePoint tripStart = tripNo == 1 ? vehiclePlan.start : vehiclePlan.end;
        return new DispatchTrip(
                vehiclePlan.vehicleIndex,
                vehiclePlan.vehicleId,
                vehiclePlan.vehicleName,
                vehiclePlan.vehicleType,
                tripNo,
                vehiclePlan.ratedCapacityKg,
                vehiclePlan.maxCapacityKg,
                vehiclePlan.targetLoadWeightKg,
                tripStart,
                vehiclePlan.end);
    }

    private String dispatchMode(Map<String, Object> request) {
        String value = textOrDefault(request.get("dispatchMode"), "USER_ORDER").trim().toUpperCase();
        if ("ROUND_ROBIN".equals(value) || "USER_ORDER_THEN_ROUND_ROBIN".equals(value)
                || "WORK_HOURS".equals(value)) {
            return value;
        }
        return "USER_ORDER";
    }

    private List<RoutePoint> endCandidates(Map<String, Object> request, RoutePoint fallbackEnd) {
        List<RoutePoint> candidates = new ArrayList<RoutePoint>();
        for (Map<String, Object> row : maps(request.get("endCandidates"))) {
            RoutePoint candidate = anchorPointFromMap(row, fallbackEnd);
            if (candidate != null && candidate.hasCoordinate()) {
                addUniquePoint(candidates, candidate);
            }
        }
        if (candidates.isEmpty()) {
            candidates.add(fallbackEnd);
        }
        return candidates;
    }

    private RoutePoint anchorPointFromMap(Map<String, Object> row, RoutePoint fallback) {
        Double longitude = toDouble(row.get("longitude"));
        Double latitude = toDouble(row.get("latitude"));
        if (longitude == null || latitude == null) {
            return null;
        }
        String sourceFacilityId = sourceFacilityId(row.get("sourceFacilityId"), row.get("facilityId"));
        Long facilityId = numericFacilityId(sourceFacilityId);
        String name = textOrDefault(row.get("facilityName"), fallback.getFacilityName());
        return new RoutePoint(facilityId == null ? fallback.getFacilityId() : facilityId,
                facilityId == null ? sourceFacilityId : String.valueOf(facilityId), name, longitude, latitude,
                null, 0D, 0D, null, 0D, null, "ANCHOR");
    }
    private RoutePoint anchorPointFromVehicle(Map<String, Object> vehicle, String prefix, RoutePoint fallback) {
        Double longitude = toDouble(vehicle.get(prefix + "Longitude"));
        Double latitude = toDouble(vehicle.get(prefix + "Latitude"));
        if (longitude == null || latitude == null) {
            return fallback;
        }
        String name = textOrDefault(vehicle.get(prefix + "FacilityName"), fallback.getFacilityName());
        String sourceFacilityId = sourceFacilityId(vehicle.get(prefix + "SourceFacilityId"), vehicle.get(prefix + "FacilityId"));
        Long facilityId = numericFacilityId(sourceFacilityId);
        return new RoutePoint(facilityId == null ? fallback.getFacilityId() : facilityId,
                facilityId == null ? sourceFacilityId : String.valueOf(facilityId), name, longitude, latitude,
                null, 0D, 0D, null, 0D, null, "ANCHOR");
    }

    private double totalRouteCapacity(List<Map<String, Object>> routes) {
        double total = 0D;
        for (Map<String, Object> route : routes) {
            total += valueOrZero(toDouble(route.get("ratedCapacityKg")));
        }
        return total;
    }

    private double totalPlannedCapacity(List<DispatchTrip> plan) {
        double total = 0D;
        for (DispatchTrip trip : plan) {
            total += trip.ratedCapacityKg;
        }
        return total;
    }

    private Map<String, Object> multiRouteView(int routeNo, List<RoutePoint> route, Map<String, Object> request,
                                               DispatchTrip trip, DistanceContext planningContext,
                                               DistanceContext displayContext, boolean retainRoadSegments) {
        Map<String, Object> view = new HashMap<String, Object>();
        List<RoutePoint> collected = collectedPoints(route);
        double weight = sumEstimatedWeight(collected);
        SpeedProfile profile = speedProfile(request);
        List<Map<String, Object>> planningSegments = segmentViews(route, profile, planningContext);
        List<Map<String, Object>> displaySegments = (!planningContext.useRoadPath && !displayContext.useRoadPath)
                || displayContext == planningContext
                ? planningSegments
                : segmentViews(route, profile, displayContext);
        view.put("routeNo", routeNo);
        view.put("vehicleIndex", trip.vehicleIndex);
        view.put("vehicleId", trip.vehicleId);
        view.put("vehicleName", trip.vehicleName);
        view.put("vehicleType", trip.vehicleType);
        view.put("tripNo", trip.tripNo);
        view.put("ratedCapacityKg", round(trip.ratedCapacityKg));
        view.put("maxCapacityKg", round(trip.maxCapacityKg));
        view.put("targetLoadWeightKg", round(trip.targetLoadWeightKg));
        view.put("pointCount", collected.size());
        view.put("sequence", sequence(route));
        view.put("estimatedWeightKg", round(weight));
        view.put("estimatedVolumeLiter", round(sumEstimatedVolume(collected)));
        view.put("loadRate", trip.ratedCapacityKg <= 0D ? 0D : round(weight / trip.ratedCapacityKg));
        double planningDistance = sumSegmentDistance(planningSegments);
        double planningTravelDurationMinutes = sumSegmentDuration(planningSegments);
        double displayDistance = sumSegmentDistance(displaySegments);
        double displayTravelDurationMinutes = sumSegmentDuration(displaySegments);
        double operationDurationMinutes = sumOperationDuration(collected, request) + terminalUnloadDuration(request);
        double totalDurationMinutes = planningTravelDurationMinutes + operationDurationMinutes;
        double displayTotalDurationMinutes = displayTravelDurationMinutes + operationDurationMinutes;
        double workLimitMinutes = positiveOrDefault(request, "workHours", 8D) * 60D;
        // Planning metrics are independent from map rendering mode.
        view.put("distance", round(planningDistance));
        view.put("travelDurationMinutes", round(planningTravelDurationMinutes));
        view.put("operationDurationMinutes", round(operationDurationMinutes));
        view.put("terminalUnloadMinutes", round(terminalUnloadDuration(request)));
        view.put("totalDurationMinutes", round(totalDurationMinutes));
        view.put("durationMinutes", round(totalDurationMinutes));
        view.put("planningDistance", round(planningDistance));
        view.put("planningTravelDurationMinutes", round(planningTravelDurationMinutes));
        view.put("planningTotalDurationMinutes", round(totalDurationMinutes));
        view.put("displayDistance", round(displayDistance));
        view.put("displayTravelDurationMinutes", round(displayTravelDurationMinutes));
        view.put("displayTotalDurationMinutes", round(displayTotalDurationMinutes));
        view.put("workLimitMinutes", round(workLimitMinutes));
        view.put("workLimitHours", round(workLimitMinutes / 60D));
        view.put("timeExceeded", totalDurationMinutes > workLimitMinutes);
        view.put("overdueMinutes", round(Math.max(0D, totalDurationMinutes - workLimitMinutes)));
        view.put("points", pointViews(route, request));
        view.put("segments", displaySegments);
        if (retainRoadSegments) {
            // Reuse road segments already resolved during planning.
            view.put("roadSegments", planningSegments);
            view.put("roadDistance", round(planningDistance));
            view.put("roadDurationMinutes", round(planningTravelDurationMinutes));
        }
        view.put("polyline", polyline(route));
        return view;
    }

    private List<Map<String, Object>> segmentViews(List<RoutePoint> points, SpeedProfile speedProfile, DistanceContext distanceContext) {
        return segmentViews(points,speedProfile,distanceContext,false);
    }
    private List<Map<String,Object>> segmentViews(List<RoutePoint> points,SpeedProfile speedProfile,DistanceContext distanceContext,boolean allowSamePoint) {
        List<Map<String, Object>> segments = new ArrayList<Map<String, Object>>();
        for (int i = 0; i < points.size() - 1; i++) {
            RoutePoint from = points.get(i);
            RoutePoint to = points.get(i + 1);
            boolean same=allowSamePoint && sameJointCoordinate(from,to);
            RouteMapPathService.ResolvedPath resolvedPath = same ? new RouteMapPathService.ResolvedPath(directPath(from,to),0D,0D,"SAME_POINT") : distanceContext.resolvePath(from, to);
            double distance = same ? 0D : distanceContext.distance(from, to);
            SpeedDecision speed = speedProfile.forSegment(points, i, distance);
            Map<String, Object> segment = new HashMap<String, Object>();
            segment.put("order", i + 1);
            segment.put("fromFacilityId", from.getFacilityId());
            segment.put("fromFacilityName", from.getFacilityName());
            segment.put("toFacilityId", to.getFacilityId());
            segment.put("toFacilityName", to.getFacilityName());
            segment.put("distance", round(distance));
            segment.put("durationMinutes", round(minutes(distance, speed.kmh)));
            segment.put("speedKmh", round(speed.kmh));
            segment.put("speedClass", speed.speedClass);
            segment.put("speedReason", speed.reason);
            segment.put("odDurationMinutes", resolvedPath.getDurationSeconds() == null
                    ? null
                    : round(resolvedPath.getDurationSeconds() / 60D));
            segment.put("durationSource", "SEGMENT_SPEED_ESTIMATE");
            segment.put("pathSource", resolvedPath.getSource());
            segment.put("path", resolvedPath.getPath());
            segments.add(segment);
        }
        return segments;
    }

    private RouteMapPathService.ResolvedPath directResolvedPath(RoutePoint from, RoutePoint to) {
        return new RouteMapPathService.ResolvedPath(directPath(from, to), null, null, "DIRECT");
    }

    private List<Map<String, Object>> directPath(RoutePoint from, RoutePoint to) {
        List<Map<String, Object>> path = new ArrayList<Map<String, Object>>();
        appendCoordinate(path, from);
        appendCoordinate(path, to);
        return path;
    }

    private void appendCoordinate(List<Map<String, Object>> path, RoutePoint point) {
        if (!point.hasCoordinate()) {
            return;
        }
        Map<String, Object> coordinate = new HashMap<String, Object>();
        coordinate.put("longitude", point.getLongitude());
        coordinate.put("latitude", point.getLatitude());
        coordinate.put("facilityId", point.getFacilityId());
        coordinate.put("facilityName", point.getFacilityName());
        path.add(coordinate);
    }

    private List<RoutePoint> distancePoints(List<RoutePoint> sourcePoints, List<DispatchTrip> dispatchPlan,
                                            List<RoutePoint> endCandidates) {
        List<RoutePoint> points = new ArrayList<RoutePoint>(sourcePoints);
        for (DispatchTrip trip : dispatchPlan) {
            addUniquePoint(points, trip.start);
            addUniquePoint(points, trip.end);
        }
        for (RoutePoint endCandidate : endCandidates) {
            addUniquePoint(points, endCandidate);
        }
        return points;
    }

    private void addUniquePoint(List<RoutePoint> points, RoutePoint candidate) {
        if (candidate == null) {
            return;
        }
        String candidateKey = stablePointKey(candidate);
        for (RoutePoint point : points) {
            if (stablePointKey(point).equals(candidateKey)) {
                return;
            }
        }
        points.add(candidate);
    }

    private boolean isCacheablePoint(RoutePoint point) {
        return point != null && pointCode(point) != null;
    }

    private String pointCode(RoutePoint point) {
        if (point == null) return null;
        String source = point.getSourceFacilityId();
        if (source != null && !source.trim().isEmpty()) {
            try {
                return Long.parseLong(source.trim()) > 0 ? source.trim() : null;
            } catch (NumberFormatException ignored) {
                return source.trim();
            }
        }
        return point.getFacilityId() != null && point.getFacilityId() > 0
                ? String.valueOf(point.getFacilityId()) : null;
    }

    private String stablePointKey(RoutePoint point) {
        if (point == null) {
            return "null";
        }
        if (point.getSourceFacilityId() != null) {
            return "ID:" + point.getSourceFacilityId();
        }
        if (point.getFacilityId() != null) {
            return "ID:" + point.getFacilityId();
        }
        return "XY:" + point.getLongitude() + "," + point.getLatitude();
    }


    private static class MultiRouteTask {
        private final String taskId;
        private volatile String status = "QUEUED";
        private volatile String phase = "QUEUED";
        private volatile String message = "等待执行";
        private volatile String planningStrategy;
        private volatile int candidatePoints;
        private volatile int totalRoutes;
        private volatile int currentRouteNo;
        private volatile int completedRoutes;
        private volatile int assignedPoints;
        private volatile int remainingPoints;
        private volatile int currentRoutePoints;
        private volatile String currentVehicleName;
        private volatile int currentTripNo;
        private volatile boolean cancelled;
        private volatile Map<String, Object> result;
        private volatile Future<?> future;
        private volatile long startedAt = System.currentTimeMillis();
        private volatile long updatedAt = startedAt;
        private volatile long finishedAt;
        private java.util.function.Consumer<Map<String,Object>> onProgress;

        private MultiRouteTask(String taskId) {
            this.taskId = taskId;
        }

        private synchronized void update(String status, String phase, String message) {
            this.status = status;
            this.phase = phase;
            this.message = message;
            this.updatedAt = System.currentTimeMillis();
            if(onProgress!=null)onProgress.accept(view(false));
        }

        private synchronized void prepare(int candidatePoints, int totalRoutes, String planningStrategy) {
            this.candidatePoints = candidatePoints;
            this.totalRoutes = totalRoutes;
            this.planningStrategy = planningStrategy;
            this.remainingPoints = candidatePoints;
            update("RUNNING", "PREPARE", "已整理 " + candidatePoints + " 个点位，计划最多 " + totalRoutes + " 趟");
        }

        private synchronized void route(int routeNo, int totalRoutes, String vehicleName, int tripNo, String phase, String message, int currentRoutePoints, int remainingPoints) {
            this.currentRouteNo = routeNo;
            this.totalRoutes = totalRoutes;
            this.currentVehicleName = vehicleName;
            this.currentTripNo = tripNo;
            this.currentRoutePoints = currentRoutePoints;
            this.remainingPoints = remainingPoints;
            update("RUNNING", phase, message);
        }

        private synchronized void routeDone(int routeNo, int completedRoutes, int assignedPoints, int remainingPoints) {
            this.currentRouteNo = routeNo;
            this.completedRoutes = completedRoutes;
            this.assignedPoints = assignedPoints;
            this.remainingPoints = remainingPoints;
            update("RUNNING", "ROUTE_DONE", "第 " + routeNo + " 趟路线已完成");
        }

        private synchronized void complete(Map<String, Object> result) {
            this.result = result;
            Object routeCount = result.get("routeCount");
            if (routeCount instanceof Number) {
                this.completedRoutes = ((Number) routeCount).intValue();
            }
            this.finishedAt = System.currentTimeMillis();
            update("DONE", "DONE", "路线规划完成");
        }

        private synchronized void fail(Exception e) {
            this.finishedAt = System.currentTimeMillis();
            update("FAILED", "FAILED", e.getMessage() == null ? "路线规划失败" : e.getMessage());
        }

        private synchronized void cancel() {
            this.cancelled = true;
            Future<?> taskFuture = this.future;
            if (taskFuture != null) {
                taskFuture.cancel(true);
            }
            cancelled();
        }

        private synchronized void cancelled() {
            this.finishedAt = System.currentTimeMillis();
            update("CANCELLED", "CANCELLED", "路线规划已取消");
        }

        private synchronized Map<String, Object> view(boolean includeResult) {
            Map<String, Object> view = new HashMap<String, Object>();
            view.put("taskId", taskId);
            view.put("status", status);
            view.put("phase", phase);
            view.put("message", message);
            view.put("planningStrategy", planningStrategy);
            view.put("candidatePoints", candidatePoints);
            view.put("totalRoutes", totalRoutes);
            view.put("currentRouteNo", currentRouteNo);
            view.put("completedRoutes", completedRoutes);
            view.put("assignedPoints", assignedPoints);
            view.put("remainingPoints", remainingPoints);
            view.put("currentRoutePoints", currentRoutePoints);
            view.put("currentVehicleName", currentVehicleName);
            view.put("currentTripNo", currentTripNo);
            view.put("startedAt", startedAt);
            view.put("updatedAt", updatedAt);
            view.put("finishedAt", finishedAt);
            if (includeResult && result != null) {
                view.put("result", result);
            }
            return view;
        }
    }

    private class MatrixDistanceContext implements SingleRouteOptimizer.DistanceCalculator {
        private final DistanceContext delegate;
        private final Map<String, Integer> indexByKey = new HashMap<String, Integer>();
        private final double[][] distanceMeters;
        private final int pointCount;
        private long routeDistanceCalls;
        private long routeMatrixHits;
        private long routeDelegateFallbacks;

        private MatrixDistanceContext(List<RoutePoint> points, DistanceContext delegate) {
            long startedAt = System.currentTimeMillis();
            this.delegate = delegate;
            List<RoutePoint> uniquePoints = new ArrayList<RoutePoint>();
            for (RoutePoint point : points) {
                String key = matrixPointKey(point);
                if (!indexByKey.containsKey(key)) {
                    indexByKey.put(key, uniquePoints.size());
                    uniquePoints.add(point);
                }
            }
            this.pointCount = uniquePoints.size();
            this.distanceMeters = new double[pointCount][pointCount];
            long matrixEntries = 0L;
            long roadEntries = 0L;
            long directEntries = 0L;
            for (int i = 0; i < pointCount; i++) {
                if (Thread.currentThread().isInterrupted()) {
                    throw new CancellationException("多路线任务已取消");
                }
                RoutePoint from = uniquePoints.get(i);
                for (int j = 0; j < pointCount; j++) {
                    if (i == j) {
                        distanceMeters[i][j] = 0D;
                    } else {
                        RouteMapPathService.ResolvedPath resolvedPath = delegate.resolveForMatrix(from, uniquePoints.get(j));
                        distanceMeters[i][j] = resolvedPath.getDistanceMeters() == null
                                ? singleRouteOptimizer.distance(from, uniquePoints.get(j))
                                : resolvedPath.getDistanceMeters();
                        matrixEntries++;
                        String source = resolvedPath.getSource();
                        if (source != null && (source.startsWith("OD") || source.startsWith("BAIDU"))) {
                            roadEntries++;
                        } else {
                            directEntries++;
                        }
                    }
                }
            }
            log.info("Route distance matrix built: mode={}, points={}, entries={}, roadEntries={}, directEntries={}, elapsed={}ms, delegateStats={}",
                    delegate.useRoadPath ? "ROAD" : "DIRECT", pointCount, matrixEntries,
                    roadEntries, directEntries, System.currentTimeMillis() - startedAt, delegate.summary());
        }

        @Override
        public double distance(RoutePoint from, RoutePoint to) {
            routeDistanceCalls++;
            Integer fromIndex = indexByKey.get(matrixPointKey(from));
            Integer toIndex = indexByKey.get(matrixPointKey(to));
            if (fromIndex != null && toIndex != null) {
                routeMatrixHits++;
                return distanceMeters[fromIndex][toIndex];
            }
            routeDelegateFallbacks++;
            return delegate.distance(from, to);
        }

        private void resetRouteStats() {
            routeDistanceCalls = 0L;
            routeMatrixHits = 0L;
            routeDelegateFallbacks = 0L;
        }

        private String routeSummary() {
            return "matrixPoints=" + pointCount
                    + ", routeDistanceCalls=" + routeDistanceCalls
                    + ", matrixHits=" + routeMatrixHits
                    + ", delegateFallbacks=" + routeDelegateFallbacks;
        }
    }
    private boolean isRoadResolvedPath(RouteMapPathService.ResolvedPath path) {
        if (path == null || path.getDistanceMeters() == null) {
            return false;
        }
        String source = path.getSource();
        return source != null && (source.startsWith("OD") || source.startsWith("BAIDU"));
    }

    private class DistanceContext implements SingleRouteOptimizer.DistanceCalculator {
        private final boolean useRoadPath;
        private final boolean strictRoad;
        private final Map<String, RouteMapPathService.ResolvedPath> resolvedCache = new HashMap<String, RouteMapPathService.ResolvedPath>();
        private final Map<String, RouteMapPathService.ResolvedPath> preloadedDistances = new HashMap<String, RouteMapPathService.ResolvedPath>();
        private final Map<String, Integer> sourceCounts = new HashMap<String, Integer>();
        private boolean preloadAttempted;
        private long resolveCalls;
        private long cacheHits;
        private long cacheMisses;
        private long preloadedHits;
        private long preloadedMisses;

        private DistanceContext(boolean useRoadPath, boolean strictRoad) {
            this.useRoadPath = useRoadPath;
            this.strictRoad = strictRoad && useRoadPath;
        }

        private void preload(List<RoutePoint> points) {
            if (!useRoadPath) {
                return;
            }
            preloadAttempted = true;
            preloadedDistances.clear();
            preloadedDistances.putAll(routeMapPathService.preloadCachedDistances(points));
        }

        @Override
        public double distance(RoutePoint from, RoutePoint to) {
            RouteMapPathService.ResolvedPath resolvedPath = resolve(from, to);
            return resolvedPath.getDistanceMeters() == null
                    ? singleRouteOptimizer.distance(from, to)
                    : resolvedPath.getDistanceMeters();
        }

        private RouteMapPathService.ResolvedPath resolve(RoutePoint from, RoutePoint to) {
            if (Thread.currentThread().isInterrupted()) {
                throw new CancellationException("多路线任务已取消");
            }
            resolveCalls++;
            String key = pointKey(from) + "->" + pointKey(to) + "#" + (useRoadPath ? "ROAD" : "DIRECT");
            if (resolvedCache.containsKey(key)) {
                cacheHits++;
                return resolvedCache.get(key);
            }
            cacheMisses++;
            RouteMapPathService.ResolvedPath resolvedPath = preloadedResolvedPath(from, to);
            if (resolvedPath == null) {
                resolvedPath = useRoadPath
                        ? (preloadAttempted ? routeMapPathService.resolveWithoutCache(from, to) : routeMapPathService.resolve(from, to))
                        : directResolvedPath(from, to);
            }
            ensureUsablePath(from, to, resolvedPath);
            resolvedCache.put(key, resolvedPath);
            countSource(resolvedPath.getSource());
            if (useRoadPath && cacheMisses % 100 == 0) {
                log.info("Route distance resolving progress: {}", summary());
            }
            return resolvedPath;
        }

        private RouteMapPathService.ResolvedPath resolvePath(RoutePoint from, RoutePoint to) {
            RouteMapPathService.ResolvedPath path = resolve(from, to);
            if (!"OD_PRELOAD_DISTANCE".equals(path.getSource())) {
                return path;
            }
            String key = pointKey(from) + "->" + pointKey(to) + "#ROAD";
            RouteMapPathService.ResolvedPath fullPath = routeMapPathService.cachedPathStrict(from, to);
            resolvedCache.put(key, fullPath);
            resolvedCache.put(key + "#MATRIX", fullPath);
            return fullPath;
        }

        private RouteMapPathService.ResolvedPath resolveForMatrix(RoutePoint from, RoutePoint to) {
            if (Thread.currentThread().isInterrupted()) {
                throw new CancellationException("多路线任务已取消");
            }
            resolveCalls++;
            String normalKey = pointKey(from) + "->" + pointKey(to) + "#" + (useRoadPath ? "ROAD" : "DIRECT");
            String matrixKey = normalKey + "#MATRIX";
            if (resolvedCache.containsKey(matrixKey)) {
                cacheHits++;
                return resolvedCache.get(matrixKey);
            }
            if (resolvedCache.containsKey(normalKey)) {
                cacheHits++;
                RouteMapPathService.ResolvedPath resolvedPath = resolvedCache.get(normalKey);
                resolvedCache.put(matrixKey, resolvedPath);
                return resolvedPath;
            }
            cacheMisses++;
            RouteMapPathService.ResolvedPath resolvedPath = useRoadPath ? preloadedResolvedPath(from, to) : null;
            if (resolvedPath == null) {
                resolvedPath = useRoadPath
                        ? routeMapPathService.resolveWithoutCache(from, to)
                        : directResolvedPath(from, to);
            }
            ensureUsablePath(from, to, resolvedPath);
            resolvedCache.put(normalKey, resolvedPath);
            resolvedCache.put(matrixKey, resolvedPath);
            countSource(resolvedPath.getSource());
            if (useRoadPath && cacheMisses % 1000 == 0) {
                log.info("Route distance matrix resolving progress: {}", summary());
            }
            return resolvedPath;
        }

        private void ensureRoadPaths(List<RoutePoint> points) {
            if (!useRoadPath || points == null) {
                return;
            }
            long startedAt = System.currentTimeMillis();
            int pairCount = 0;
            for (RoutePoint from : points) {
                for (RoutePoint to : points) {
                    if (from == to) {
                        continue;
                    }
                    pairCount++;
                    resolve(from, to);
                }
            }
            log.info("Road OD pairs ready: points={}, directedPairs={}, elapsed={}ms, stats={}",
                    points.size(), pairCount, System.currentTimeMillis() - startedAt, summary());
        }

        private void ensureUsablePath(RoutePoint from, RoutePoint to, RouteMapPathService.ResolvedPath path) {
            if (strictRoad && !isRoadResolvedPath(path)) {
                throw new IllegalStateException("道路规划缺少可用 OD：" + pointLabel(from) + " -> " + pointLabel(to)
                        + "。已禁止使用直线距离混算，请检查百度配置或补算结果。");
            }
        }

        private String pointLabel(RoutePoint point) {
            return point == null ? "null" : String.valueOf(point.getFacilityId()) + "/" + point.getFacilityName();
        }

        private RouteMapPathService.ResolvedPath preloadedResolvedPath(RoutePoint from, RoutePoint to) {
            if (!useRoadPath || !preloadAttempted || !isCacheablePoint(from) || !isCacheablePoint(to)) {
                return null;
            }
            String key = routeMapPathService.pathKey(from, to);
            RouteMapPathService.ResolvedPath resolvedPath = preloadedDistances.get(key);
            if (resolvedPath == null) {
                preloadedMisses++;
                return null;
            }
            preloadedHits++;
            return resolvedPath;
        }

        private void countSource(String source) {
            String key = source == null ? "UNKNOWN" : source;
            Integer count = sourceCounts.get(key);
            sourceCounts.put(key, count == null ? 1 : count + 1);
        }

        private String summary() {
            return "mode=" + (useRoadPath ? "ROAD" : "DIRECT")
                    + ", calls=" + resolveCalls
                    + ", localCacheHits=" + cacheHits
                    + ", localCacheMisses=" + cacheMisses
                    + ", uniquePairs=" + resolvedCache.size()
                    + ", preloadedPairs=" + preloadedDistances.size()
                    + ", preloadedHits=" + preloadedHits
                    + ", preloadedMisses=" + preloadedMisses
                    + ", sources=" + sourceCounts;
        }

        private String pointKey(RoutePoint point) {
            if (point.getFacilityId() != null) {
                return "ID:" + point.getFacilityId();
            }
            return "XY:" + point.getLongitude() + "," + point.getLatitude();
        }
    }

    private String matrixPointKey(RoutePoint point) {
        if (point.getFacilityId() != null) {
            return "ID:" + point.getFacilityId();
        }
        return "XY:" + point.getLongitude() + "," + point.getLatitude();
    }
    private boolean useRoadPath(Map<String, Object> request) {
        Object value = request.get("useRoadPath");
        return value != null && Boolean.parseBoolean(String.valueOf(value));
    }

    private String multiRouteStrategy(Map<String, Object> request) {
        Object value = request.get("multiRouteStrategy");
        if (value == null) {
            value = request.get("planningStrategy");
        }
        String strategy = value == null ? "" : String.valueOf(value).trim().toUpperCase();
        if (STRATEGY_DIRECT_GROUP_ROAD_REFINE.equals(strategy) || STRATEGY_ROAD_GLOBAL.equals(strategy)) {
            return strategy;
        }
        if (useRoadPath(request)) {
            return STRATEGY_ROAD_GLOBAL;
        }
        return STRATEGY_DIRECT_GROUP;
    }

    private boolean multiRouteUsesRoadPath(String planningStrategy, Map<String, Object> request) {
        return STRATEGY_ROAD_GLOBAL.equals(planningStrategy) || (STRATEGY_DIRECT_GROUP.equals(planningStrategy) && useRoadPath(request));
    }

    private boolean multiRouteRefinesWithRoad(String planningStrategy) {
        return STRATEGY_DIRECT_GROUP_ROAD_REFINE.equals(planningStrategy);
    }

    private boolean displayRoadPath(Map<String, Object> request, boolean fallback) {
        Object value = request.get("displayRoadPath");
        return value == null ? fallback : Boolean.parseBoolean(String.valueOf(value));
    }

    private double sumSegmentDistance(List<Map<String, Object>> segments) {
        double total = 0D;
        for (Map<String, Object> segment : segments) {
            total += valueOrZero(toDouble(segment.get("distance")));
        }
        return total;
    }

    private double sumSegmentDuration(List<Map<String, Object>> segments) {
        double total = 0D;
        for (Map<String, Object> segment : segments) {
            total += valueOrZero(toDouble(segment.get("durationMinutes")));
        }
        return total;
    }

    private List<Map<String, Object>> polyline(List<RoutePoint> points) {
        List<Map<String, Object>> line = new ArrayList<Map<String, Object>>();
        for (RoutePoint point : points) {
            if (point.hasCoordinate()) {
                line.add(coordinate(point));
            }
        }
        return line;
    }

    private Map<String, Object> coordinate(RoutePoint point) {
        Map<String, Object> coordinate = new HashMap<String, Object>();
        coordinate.put("facilityId", point.getFacilityId());
        coordinate.put("sourceFacilityId", point.getSourceFacilityId());
        coordinate.put("longitude", point.getLongitude());
        coordinate.put("latitude", point.getLatitude());
        return coordinate;
    }

    private double minutes(double distanceMeters, double speedKmh) {
        if (speedKmh <= 0D) {
            return 0D;
        }
        return distanceMeters / (speedKmh * 1000D) * 60D;
    }

    private SpeedProfile speedProfile(Map<String, Object> request) {
        Double legacySpeed = toDouble(request.get("speedKmh"));
        if (legacySpeed != null && legacySpeed > 0D) {
            return new SpeedProfile(legacySpeed, legacySpeed, legacySpeed,
                    positiveOrDefault(request, "denseRadiusMeters", 1000D),
                    positiveOrDefault(request, "densePointThreshold", 5D),
                    positiveOrDefault(request, "transferDistanceMeters", 3000D));
        }
        return new SpeedProfile(
                positiveOrDefault(request, "denseSpeedKmh", 15D),
                positiveOrDefault(request, "normalSpeedKmh", 25D),
                positiveOrDefault(request, "transferSpeedKmh", 40D),
                positiveOrDefault(request, "denseRadiusMeters", 1000D),
                positiveOrDefault(request, "densePointThreshold", 5D),
                positiveOrDefault(request, "transferDistanceMeters", 3000D));
    }

    private double positiveOrDefault(Map<String, Object> request, String key, double fallback) {
        Double value = toDouble(request.get(key));
        return value == null || value <= 0D ? fallback : value;
    }

    private static class SpeedProfile {
        private final double denseSpeedKmh;
        private final double normalSpeedKmh;
        private final double transferSpeedKmh;
        private final double denseRadiusMeters;
        private final double densePointThreshold;
        private final double transferDistanceMeters;

        private SpeedProfile(double denseSpeedKmh, double normalSpeedKmh, double transferSpeedKmh,
                             double denseRadiusMeters, double densePointThreshold, double transferDistanceMeters) {
            this.denseSpeedKmh = denseSpeedKmh;
            this.normalSpeedKmh = normalSpeedKmh;
            this.transferSpeedKmh = transferSpeedKmh;
            this.denseRadiusMeters = denseRadiusMeters;
            this.densePointThreshold = densePointThreshold;
            this.transferDistanceMeters = transferDistanceMeters;
        }

        private SpeedDecision forSegment(List<RoutePoint> points, int index, double distanceMeters) {
            return forEdge(points, points.get(index), points.get(index + 1),
                    index == 0 || index == points.size() - 2, distanceMeters);
        }

        private SpeedDecision forEdge(List<RoutePoint> points, RoutePoint from, RoutePoint to,
                                      boolean terminalEdge, double distanceMeters) {
            if (terminalEdge) {
                return new SpeedDecision(transferSpeedKmh, "TRANSFER", "起点/终点场站转场");
            }
            if (distanceMeters >= transferDistanceMeters) {
                return new SpeedDecision(transferSpeedKmh, "TRANSFER", "长距离转场");
            }
            if (!from.hasCoordinate() || !to.hasCoordinate()) {
                return new SpeedDecision(normalSpeedKmh, "NORMAL", "普通收运路段");
            }
            double midLongitude = (from.getLongitude() + to.getLongitude()) / 2D;
            double midLatitude = (from.getLatitude() + to.getLatitude()) / 2D;
            int nearby = 0;
            for (int i = 1; i < points.size() - 1; i++) {
                RoutePoint point = points.get(i);
                if (point.hasCoordinate() && haversineMeters(midLongitude, midLatitude,
                        point.getLongitude(), point.getLatitude()) <= denseRadiusMeters) {
                    nearby++;
                }
            }
            if (nearby >= densePointThreshold) {
                return new SpeedDecision(denseSpeedKmh, "DENSE", "一公里范围内点位较密集(" + nearby + "个)");
            }
            return new SpeedDecision(normalSpeedKmh, "NORMAL", "普通收运路段");
        }
    }

    private static class SpeedDecision {
        private final double kmh;
        private final String speedClass;
        private final String reason;

        private SpeedDecision(double kmh, String speedClass, String reason) {
            this.kmh = kmh;
            this.speedClass = speedClass;
            this.reason = reason;
        }
    }

    private static double haversineMeters(double longitude1, double latitude1,
                                          double longitude2, double latitude2) {
        double earthRadius = 6371000D;
        double dLat = Math.toRadians(latitude2 - latitude1);
        double dLon = Math.toRadians(longitude2 - longitude1);
        double lat1 = Math.toRadians(latitude1);
        double lat2 = Math.toRadians(latitude2);
        double a = Math.sin(dLat / 2D) * Math.sin(dLat / 2D)
                + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2D) * Math.sin(dLon / 2D);
        return 2D * earthRadius * Math.atan2(Math.sqrt(a), Math.sqrt(1D - a));
    }

    private String buildMultiMessage(boolean companyMode, String planningStrategy) {
        String distanceMode;
        if (STRATEGY_DIRECT_GROUP_ROAD_REFINE.equals(planningStrategy)) {
            distanceMode = "当前先用直线距离快速分组，再对每趟路线内部按 OD 缓存/百度补算道路距离精排。";
        } else if (STRATEGY_ROAD_GLOBAL.equals(planningStrategy)) {
            distanceMode = "当前先补齐全部有向道路 OD 点对，再按统一道路距离选择点位和生成路线；补算失败则停止本次道路规划。";
        } else {
            distanceMode = "当前使用点位直线距离选择点位和生成路线，未开启真实道路算路。";
        }
        if (companyMode) {
            return "已按公司点位池、预计垃圾量和目标装载率生成多路线预览。若公司维护了场站坐标，则使用传入的真实起终点；未传坐标时回退到点位中心。" + distanceMode;
        }
        return "已按路线点位池、预计垃圾量和目标装载率生成多路线预览。传入起终点坐标时使用页面配置；未传坐标时回退到原路线首尾点。" + distanceMode;
    }

    private boolean hasAnchorCoordinate(Map<String, Object> request, String prefix) {
        return toDouble(request.get(prefix + "Longitude")) != null && toDouble(request.get(prefix + "Latitude")) != null;
    }

    private RoutePoint anchorPoint(Map<String, Object> request, List<RoutePoint> points, String prefix,
                                   Long facilityId, String name) {
        Double longitude = toDouble(request.get(prefix + "Longitude"));
        Double latitude = toDouble(request.get(prefix + "Latitude"));
        if (longitude == null || latitude == null) {
            longitude = centroidLongitude(points);
            latitude = centroidLatitude(points);
        }
        String anchorName = textOrDefault(request.get(prefix + "FacilityName"), name);
        String sourceFacilityId = sourceFacilityId(request.get(prefix + "SourceFacilityId"), request.get(prefix + "FacilityId"));
        Long configuredFacilityId = numericFacilityId(sourceFacilityId);
        Long effectiveFacilityId = configuredFacilityId != null && configuredFacilityId > 0 ? configuredFacilityId : facilityId;
        return new RoutePoint(effectiveFacilityId, configuredFacilityId == null ? sourceFacilityId : String.valueOf(configuredFacilityId),
                anchorName, longitude, latitude, null, 0D, 0D, null, 0D, null, "ANCHOR");
    }

    private double centroidLongitude(List<RoutePoint> points) {
        double total = 0D;
        int count = 0;
        for (RoutePoint point : points) {
            if (point.getLongitude() != null) {
                total += point.getLongitude();
                count++;
            }
        }
        return count == 0 ? 0D : total / count;
    }

    private double centroidLatitude(List<RoutePoint> points) {
        double total = 0D;
        int count = 0;
        for (RoutePoint point : points) {
            if (point.getLatitude() != null) {
                total += point.getLatitude();
                count++;
            }
        }
        return count == 0 ? 0D : total / count;
    }

    private double ratedCapacityKg(Map<String, Object> request) {
        Double value = toDouble(request.get("ratedCapacityKg"));
        return value == null || value <= 0D ? 0D : value;
    }

    private double defaultedRatedCapacityKg(Map<String, Object> request) {
        double value = ratedCapacityKg(request);
        return value <= 0D ? 5000D : value;
    }

    private double maxCapacityKg(Map<String, Object> request, double ratedCapacityKg) {
        Double value = toDouble(request.get("maxCapacityKg"));
        if (value == null || value <= 0D) {
            return ratedCapacityKg;
        }
        return value;
    }

    private int maxRoutes(Map<String, Object> request) {
        Integer value = toInteger(request.get("maxRoutes"));
        if (value == null || value <= 0) {
            return 10;
        }
        return value;
    }

    private double targetLoadRate(Map<String, Object> request) {
        Double value = toDouble(request.get("targetLoadRate"));
        return value == null || value <= 0D ? 0.9D : value;
    }

    private double loadRate(List<RoutePoint> points, Map<String, Object> request) {
        double ratedCapacityKg = ratedCapacityKg(request);
        if (ratedCapacityKg <= 0D) {
            return 0D;
        }
        return round(sumEstimatedWeight(points) / ratedCapacityKg);
    }

    private double sumEstimatedWeight(List<RoutePoint> points) {
        double total = 0D;
        for (RoutePoint point : points) {
            total += valueOrZero(point.getEstimatedWeightKg());
        }
        return total;
    }

    private double sumEstimatedVolume(List<RoutePoint> points) {
        double total = 0D;
        for (RoutePoint point : points) {
            total += valueOrZero(point.getEstimatedVolumeLiter());
        }
        return total;
    }

    private double sumOperationDuration(List<RoutePoint> points, Map<String, Object> request) {
        double total = 0D;
        for (RoutePoint point : points) {
            total += operationDuration(point, request, false);
        }
        return total;
    }

    private double terminalUnloadDuration(Map<String, Object> request) {
        return Math.max(0D, requestNumber(request, "terminalUnloadMinutes", 15D));
    }

    private double operationDuration(RoutePoint point, Map<String, Object> request, boolean routeAnchor) {
        if (point == null || request == null || routeAnchor || "ANCHOR".equals(point.getWeightSource())) {
            return 0D;
        }
        double secondsPerContainer = requestNumber(request, "secondsPerContainer", 35D);
        double minutesPerPoint = requestNumber(request, "minutesPerPoint", 3D);
        return bucketHandlingUnits(point) * secondsPerContainer / 60D + minutesPerPoint;
    }

    /**
     * Returns handling units: one per 660L bucket and one per two 240L buckets.
     */
    private double bucketHandlingUnits(RoutePoint point) {
        String containerInfo = point.getContainerInfo();
        if (containerInfo == null || containerInfo.trim().isEmpty()) {
            return valueOrZero(point.getContainerCount());
        }
        double units = 0D;
        boolean parsed = false;
        String[] parts = containerInfo.split(",");
        for (String part : parts) {
            String[] pair = part.split("/");
            if (pair.length != 2) {
                continue;
            }
            try {
                double size = Double.parseDouble(pair[0].trim());
                double count = Double.parseDouble(pair[1].trim());
                if (count < 0D) {
                    continue;
                }
                parsed = true;
                if (Math.abs(size - 240D) < 0.001D) {
                    units += Math.ceil(count / 2D);
                } else {
                    units += count;
                }
            } catch (NumberFormatException ignored) {
                // Ignore malformed bucket specification.
            }
        }
        return parsed ? units : valueOrZero(point.getContainerCount());
    }

    private double requestNumber(Map<String, Object> request, String key, double fallback) {
        if (request == null) {
            return fallback;
        }
        Double value = toDouble(request.get(key));
        return value == null ? fallback : value;
    }

    private double valueOrZero(Double value) {
        return value == null ? 0D : value;
    }

    private double sumAssignedWeight(List<Map<String, Object>> routes) {
        double total = 0D;
        for (Map<String, Object> route : routes) {
            total += valueOrZero(toDouble(route.get("estimatedWeightKg")));
        }
        return total;
    }

    private int pointsInRoutes(List<Map<String, Object>> routes) {
        int total = 0;
        for (Map<String, Object> route : routes) {
            Integer pointCount = toInteger(route.get("pointCount"));
            total += pointCount == null ? 0 : pointCount;
        }
        return total;
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> maps(Object value) {
        if (value instanceof List<?>) {
            List<Map<String, Object>> rows = new ArrayList<Map<String, Object>>();
            for (Object item : (List<?>) value) {
                if (item instanceof Map<?, ?>) {
                    rows.add((Map<String, Object>) item);
                }
            }
            return rows;
        }
        return new ArrayList<Map<String, Object>>();
    }

    private double positiveOrDefault(Double value, double fallback) {
        return value == null || value <= 0D ? fallback : value;
    }

    private int positiveOrDefault(Integer value, int fallback) {
        return value == null || value <= 0 ? fallback : value;
    }
    private String textOrDefault(Object value, String fallback) {
        if (value == null) {
            return fallback;
        }
        String text = String.valueOf(value).trim();
        return text.isEmpty() ? fallback : text;
    }

    private String sourceFacilityId(Object sourceValue, Object facilityValue) {
        Object value = sourceValue == null ? facilityValue : sourceValue;
        if (value == null) return null;
        String text = String.valueOf(value).trim();
        return text.isEmpty() ? null : text;
    }

    private Long numericFacilityId(String sourceFacilityId) {
        if (sourceFacilityId == null || sourceFacilityId.isEmpty()) return null;
        try {
            return Long.valueOf(sourceFacilityId);
        } catch (NumberFormatException ignored) {
            return null;
        }
    }

    private Long toLong(Object value) {
        if (value == null) {
            return null;
        }
        if (value instanceof Number) {
            return ((Number) value).longValue();
        }
        return Long.valueOf(String.valueOf(value));
    }

    private Set<Long> toLongSet(Object value) {
        Set<Long> values = new HashSet<Long>();
        if (value == null) {
            return values;
        }
        if (value instanceof Iterable<?>) {
            for (Object item : (Iterable<?>) value) {
                if (item != null) {
                    values.add(toLong(item));
                }
            }
            return values;
        }
        String text = String.valueOf(value);
        if (text.trim().isEmpty()) {
            return values;
        }
        for (String item : text.split(",")) {
            if (!item.trim().isEmpty()) {
                values.add(Long.valueOf(item.trim()));
            }
        }
        return values;
    }

    private Integer toInteger(Object value) {
        if (value == null) {
            return null;
        }
        if (value instanceof Number) {
            return ((Number) value).intValue();
        }
        return Integer.valueOf(String.valueOf(value));
    }

    private Double toDouble(Object value) {
        if (value == null) {
            return null;
        }
        if (value instanceof BigDecimal) {
            return ((BigDecimal) value).doubleValue();
        }
        if (value instanceof Number) {
            return ((Number) value).doubleValue();
        }
        String text = String.valueOf(value);
        if (text.trim().isEmpty()) {
            return null;
        }
        return Double.valueOf(text);
    }

    private double round(double value) {
        return Math.round(value * 100D) / 100D;
    }

    private static class VehiclePlan {
        private final int vehicleIndex;
        private final String vehicleId;
        private final String vehicleName;
        private final String vehicleType;
        private final int tripCount;
        private final double ratedCapacityKg;
        private final double maxCapacityKg;
        private final double targetLoadWeightKg;
        private final RoutePoint start;
        private final RoutePoint end;

        private VehiclePlan(int vehicleIndex, String vehicleId, String vehicleName, String vehicleType, int tripCount,
                            double ratedCapacityKg, double maxCapacityKg, double targetLoadWeightKg,
                            RoutePoint start, RoutePoint end) {
            this.vehicleIndex = vehicleIndex;
            this.vehicleId = vehicleId;
            this.vehicleName = vehicleName;
            this.vehicleType = vehicleType;
            this.tripCount = tripCount;
            this.ratedCapacityKg = ratedCapacityKg;
            this.maxCapacityKg = maxCapacityKg;
            this.targetLoadWeightKg = targetLoadWeightKg;
            this.start = start;
            this.end = end;
        }
    }
    private static class DispatchTrip {
        private final int vehicleIndex;
        private final String vehicleId;
        private final String vehicleName;
        private final String vehicleType;
        private final int tripNo;
        private final double ratedCapacityKg;
        private final double maxCapacityKg;
        private final double targetLoadWeightKg;
        private final RoutePoint start;
        private final RoutePoint end;

        private DispatchTrip(int vehicleIndex, String vehicleId, String vehicleName, String vehicleType, int tripNo,
                             double ratedCapacityKg, double maxCapacityKg, double targetLoadWeightKg,
                             RoutePoint start, RoutePoint end) {
            this.vehicleIndex = vehicleIndex;
            this.vehicleId = vehicleId;
            this.vehicleName = vehicleName;
            this.vehicleType = vehicleType;
            this.tripNo = tripNo;
            this.ratedCapacityKg = ratedCapacityKg;
            this.maxCapacityKg = maxCapacityKg;
            this.targetLoadWeightKg = targetLoadWeightKg;
            this.start = start;
            this.end = end;
        }

        private DispatchTrip withStartAndEnd(RoutePoint start, RoutePoint end) {
            return new DispatchTrip(vehicleIndex, vehicleId, vehicleName, vehicleType, tripNo,
                    ratedCapacityKg, maxCapacityKg, targetLoadWeightKg, start, end);
        }
    }

    private static class RouteChoice {
        private final RoutePoint end;
        private final List<RoutePoint> route;
        private final double distance;

        private RouteChoice(RoutePoint end, List<RoutePoint> route, double distance) {
            this.end = end;
            this.route = route;
            this.distance = distance;
        }
    }
    private static class InsertChoice {
        private final RoutePoint point;
        private final int insertIndex;
        private final double increase;

        private InsertChoice(RoutePoint point, int insertIndex, double increase) {
            this.point = point;
            this.insertIndex = insertIndex;
            this.increase = increase;
        }
    }
}

