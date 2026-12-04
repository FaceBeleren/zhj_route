package com.zhj.route.service;

import com.zhj.route.algorithm.RoutePoint;
import org.junit.jupiter.api.Test;
import java.util.*;
import static com.zhj.route.service.SelectedPointsOnceTest.map;
import static com.zhj.route.service.SelectedPointsOnceTest.point;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

class RoadSegmentSpeedContextTest {
    private RouteOptimizeService service(double meters) {
        RouteMapPathService paths = mock(RouteMapPathService.class);
        when(paths.preloadCachedDistances(anyList())).thenReturn(Collections.emptyMap());
        when(paths.resolveWithoutCache(any(), any())).thenAnswer(call -> {
            RoutePoint from = call.getArgument(0), to = call.getArgument(1);
            return new RouteMapPathService.ResolvedPath(Arrays.asList(map("longitude", from.getLongitude(), "latitude", from.getLatitude()),
                    map("longitude", to.getLongitude(), "latitude", to.getLatitude())), meters, 100D, "OD_CACHE");
        });
        return new RouteOptimizeService(null, paths, mock(RouteOptimizeTraceService.class));
    }
    private Map<String,Object> request(List<Map<String,Object>> pair) {
        return map("points", pair, "displayRoadPath", true, "denseSpeedKmh", 10D, "normalSpeedKmh", 20D, "transferSpeedKmh", 40D);
    }
    private Map<String,Object> first(Map<String,Object> result) {
        return SmallWindowPlanningService.maps(result.get("segments")).get(0);
    }
    @Test void collectionPairIsNotATerminalTrip() {
        Map<String,Object> segment = first(service(1000).routeSegmentsPreview(request(Arrays.asList(point(1,"MIDDLE"), point(2,"MIDDLE")))));
        assertEquals("NORMAL", segment.get("speedClass"));
        assertEquals(20D, segment.get("speedKmh"));
        assertEquals(3D, segment.get("durationMinutes"));
    }
    @Test void fullTripDensityAppliesToNewInternalEdgeAndMatchesWholeTripCalculation() {
        List<Map<String,Object>> points = new ArrayList<>();
        points.add(point(0,"START")); for(int i=1;i<=5;i++) points.add(point(i,"MIDDLE")); points.add(point(9,"END"));
        Map<String,Object> pairRequest = request(Arrays.asList(points.get(1),points.get(2)));
        pairRequest.put("speedContextPoints", points);
        RouteOptimizeService service = service(1000);
        Map<String,Object> pair = first(service.routeSegmentsPreview(pairRequest));
        Map<String,Object> whole = SmallWindowPlanningService.maps(service.routeSegmentsPreview(request(points)).get("segments")).get(1);
        assertEquals("DENSE", pair.get("speedClass"));
        assertEquals(6D, pair.get("durationMinutes"));
        assertEquals(whole.get("speedKmh"),pair.get("speedKmh"));
        assertEquals(whole.get("durationMinutes"),pair.get("durationMinutes"));
    }
    @Test void actualTerminalAndLongDistanceTransfersStillUseTransferSpeed() {
        RouteOptimizeService service = service(1000);
        assertEquals("TRANSFER", first(service.routeSegmentsPreview(request(Arrays.asList(point(0,"START"),point(1,"MIDDLE"))))).get("speedClass"));
        assertEquals("TRANSFER", first(service.routeSegmentsPreview(request(Arrays.asList(point(1,"MIDDLE"),point(9,"END"))))).get("speedClass"));
        assertEquals("TRANSFER", first(service(4000).routeSegmentsPreview(request(Arrays.asList(point(1,"MIDDLE"),point(2,"MIDDLE"))))).get("speedClass"));
    }
    @Test void legacyUniformSpeedRemainsUniformAcrossBothKindsOfSegments() {
        Map<String,Object> request = request(Arrays.asList(point(1,"MIDDLE"),point(2,"MIDDLE")));
        request.put("speedKmh",30D);
        assertEquals(2D, first(service(1000).routeSegmentsPreview(request)).get("durationMinutes"));
    }
}
