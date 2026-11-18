package com.zhj.route.service;

import com.zhj.route.algorithm.RoutePoint;
import org.junit.jupiter.api.Test;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import static com.zhj.route.service.SelectedPointsOnceTest.map;
import static com.zhj.route.service.SelectedPointsOnceTest.point;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class AssignedTripPlanningTest {
    @Test
    void initialOptimizationKeepsSharedCollectionsAndOrderedWaypoints() {
        Map<String, Object> shared = point(2, "MIDDLE");
        Map<String, Object> firstEnd = point(9, "END");
        firstEnd.put("unload", true);
        List<Map<String, Object>> routes = rows(service().fillAssignedTrips(map("trips", Arrays.asList(
                trip(true, point(1, "START"), point(4, "VIA"), point(5, "VIA"), shared, firstEnd),
                trip(true, point(9, "START"), shared, point(10, "END"))))).get("routes"));
        List<Map<String, Object>> first = rows(routes.get(0).get("points"));
        assertEquals(Arrays.asList(1, 4, 5, 9), ids(first).stream().filter(id -> id != 2).collect(Collectors.toList()));
        assertEquals(Arrays.asList(9, 2, 10), ids(rows(routes.get(1).get("points"))));
        assertEquals(15D, first.get(first.size() - 1).get("operationDurationMinutes"));
        assertEquals(0D, rows(routes.get(1).get("points")).get(2).get("operationDurationMinutes"));
    }

    @Test
    void insertsOnePointAtCheapestEligibleGapWithoutReorderingExistingPoints() {
        Map<String, Object> first = trip(true, point(1, "START"), point(9, "END"));
        Map<String, Object> second = trip(true, point(9, "START"), point(3, "MIDDLE"), point(10, "END"));
        Map<String, Object> pending = point(7, "MIDDLE");
        RouteOptimizeService service = service();
        Map<String, Object> result = service.fillAssignedTrips(map("trips", Arrays.asList(first, second), "insertPoint", pending));
        assertEquals(1, result.get("tripIndex"));
        assertEquals(-8D, result.get("increaseMeters"));
        assertEquals(Arrays.asList(9, 3, 7, 10), ids(rows(rows(result.get("routes")).get(0).get("points"))));
        assertEquals(Arrays.asList(9, 3, 10), ids(rows(second.get("points"))));

        second.put("acceptsInsertions", false);
        assertEquals(0, service.fillAssignedTrips(map("trips", Arrays.asList(first, second), "insertPoint", pending)).get("tripIndex"));
        first.put("acceptsInsertions", false);
        assertThrows(IllegalArgumentException.class,
                () -> service.fillAssignedTrips(map("trips", Arrays.asList(first, second), "insertPoint", pending)));
    }

    @SafeVarargs
    private static Map<String, Object> trip(boolean acceptsInsertions, Map<String, Object>... points) {
        return map("points", Arrays.asList(points), "acceptsInsertions", acceptsInsertions);
    }

    private static List<Map<String, Object>> rows(Object value) {
        return SmallWindowPlanningService.maps(value);
    }

    private static List<Integer> ids(List<Map<String, Object>> points) {
        return points.stream().map(point -> ((Number) point.get("facilityId")).intValue()).collect(Collectors.toList());
    }

    private static RouteOptimizeService service() {
        RouteMapPathService paths = mock(RouteMapPathService.class);
        when(paths.preloadCachedDistances(anyList())).thenReturn(Collections.emptyMap());
        when(paths.resolveWithoutCache(any(), any())).thenAnswer(call -> {
            RoutePoint from = call.getArgument(0);
            RoutePoint to = call.getArgument(1);
            double meters = (from.getFacilityId() == 3 && to.getFacilityId() == 7)
                    || (from.getFacilityId() == 7 && to.getFacilityId() == 10) ? 1D : 10D;
            return new RouteMapPathService.ResolvedPath(Arrays.asList(
                    map("longitude", from.getLongitude(), "latitude", from.getLatitude()),
                    map("longitude", to.getLongitude(), "latitude", to.getLatitude())), meters, 1D, "OD_CACHE");
        });
        return new RouteOptimizeService(null, paths, mock(RouteOptimizeTraceService.class));
    }
}
