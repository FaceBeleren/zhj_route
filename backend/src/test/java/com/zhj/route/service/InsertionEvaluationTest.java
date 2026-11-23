package com.zhj.route.service;

import com.zhj.route.algorithm.InsertionEvaluation;
import org.junit.jupiter.api.Test;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;
import static com.zhj.route.service.SelectedPointsOnceTest.map;

class InsertionEvaluationTest {
    private RouteOptimizeService service() {
        return new RouteOptimizeService(null, mock(RouteMapPathService.class), mock(RouteOptimizeTraceService.class));
    }

    private Map<String, Object> request(List<Map<String, Object>> points) {
        return map("points", points, "startLongitude", 118D, "startLatitude", 36D,
                "endLongitude", 118D, "endLatitude", 36D, "ratedCapacityKg", 100D,
                "targetLoadRate", 0.1D, "maxRoutes", 1, "dispatchMode", "USER_ORDER");
    }

    private Map<String, Object> point(int id, double weight, double offset) {
        return map("facilityId", id, "facilityType", 6, "longitude", 118D + offset, "latitude", 36D,
                "facilityName", "P" + id, "estimatedWeightKg", weight);
    }

    @Test void defaultModePreservesOriginalSelectionAndWeightedModeCollectsMoreForTheDetour() {
        Map<String, Object> request = request(Arrays.asList(point(1, 10, 0.01), point(2, 100, 0.02)));
        Map<String, Object> original = service().optimizeMultiPreview(request);
        request.put("insertionEvaluation", "DISTANCE");
        Map<String, Object> distance = service().optimizeMultiPreview(request);
        assertEquals(original.get("routes"), distance.get("routes"));
        assertEquals(10D, ((Number) distance.get("assignedWeightKg")).doubleValue());
        request.put("insertionEvaluation", "PER_KG");
        Map<String, Object> weighted = service().optimizeMultiPreview(request);
        assertEquals(100D, ((Number) weighted.get("assignedWeightKg")).doubleValue());
    }

    @Test void estimatesUseVolumeThenMedianAndDoNotChangeDefaultMode() {
        List<Map<String, Object>> rows = Arrays.asList(map("estimatedWeightKg", 20D),
                map("estimatedWeightKg", 100D), map("estimatedWeightKg", 0D),
                map("estimatedWeightKg", 0D, "estimatedVolumeLiter", 480D, "litersPerTon", 8000D));
        InsertionEvaluation.fillWeights(rows, Collections.emptyMap());
        assertEquals(0D, rows.get(2).get("estimatedWeightKg"));
        InsertionEvaluation.fillWeights(rows, map("insertionEvaluation", "PER_KG"));
        assertEquals(60D, rows.get(2).get("estimatedWeightKg"));
        assertEquals(60D, rows.get(3).get("estimatedWeightKg"));
        assertEquals("MISSING_WEIGHT_ESTIMATE", rows.get(2).get("weightSource"));
    }

    @Test void missingWeightIsCountedInCapacityAndOriginalInputStaysIntact() {
        Map<String, Object> unknown = point(1, 0, 0.01);
        Map<String, Object> request = request(Arrays.asList(unknown, point(2, 70, 0.02)));
        request.put("insertionEvaluation", "PER_KG");
        request.put("missingWeightKg", 50D);
        request.put("targetLoadRate", 1D);
        Map<String, Object> result = service().optimizeMultiPreview(request);
        assertEquals(1, ((Number) result.get("assignedPointCount")).intValue());
        assertEquals(0D, unknown.get("estimatedWeightKg"));
    }

    @Test void bucketDetailsUseCurrentDensityBeforeMedianFallback() {
        Map<String, Object> point = map("estimatedWeightKg", 0D, "containerInfo", "660/2,240/2");
        InsertionEvaluation.fillWeights(Collections.singletonList(point),
                map("insertionEvaluation", "PER_KG", "garbageDensityKgM3", 100D));
        assertEquals(180D, point.get("estimatedWeightKg"));
        assertEquals("VOLUME_ESTIMATE", point.get("weightSource"));
    }

    @Test void allUnknownFallsBackToDistanceAndCanStillBeCollected() {
        Map<String, Object> request = request(Arrays.asList(point(1, 0, 0.01), point(2, 0, 0.02)));
        request.put("insertionEvaluation", "PER_KG");
        Map<String, Object> result = service().optimizeMultiPreview(request);
        assertEquals(false, result.get("weightedInsertionActive"));
        assertEquals(2, ((Number) result.get("assignedPointCount")).intValue());
        assertFalse(String.valueOf(result.get("weightEstimateWarning")).isEmpty());
    }
}
