package com.zhj.route.service;
import org.junit.jupiter.api.Test;
import java.time.*;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
class ParkingClusterTest {
    private ParkingCluster.Event event(String day,String car,double lng,int minutes) {
        long start=LocalDate.parse(day).atTime(8,0).atZone(ZoneId.of("Asia/Shanghai")).toInstant().toEpochMilli();
        return new ParkingCluster.Event(car,lng,36.8,start,start+minutes*60000L);
    }
    @Test void replayKeepsStableEventsAndHiddenGroups() {
        ParkingAnalysisService service=new ParkingAnalysisService(null,null,null);
        ParkingCluster.Event e=event("2026-12-01","A",118,2);
        Map<String,Object> row=new HashMap<>();
        row.put("longitude",e.longitude); row.put("latitude",e.latitude); row.put("carCode",e.carCode);
        row.put("startTime",e.startTime); row.put("endTime",e.endTime);
        row.put("originalStartTime",e.startTime); row.put("originalEndTime",e.endTime);
        Map<String,Object> params=new HashMap<>();
        params.put("events",Arrays.asList(row,row)); params.put("minDays",2);
        Map<String,Object> replay=service.replay(params);
        List<?> events=(List<?>)replay.get("events");
        assertEquals(1,events.size());
        ParkingCluster.Event restored=(ParkingCluster.Event)events.get(0);
        assertEquals(e.eventId,restored.eventId);
        assertEquals("U1",restored.hotspotId);
        assertTrue(((List<?>)replay.get("groups")).isEmpty());
        service.close();
    }
    @Test void preservesDistinctDaysAcrossVehiclesAndDurationMedian() {
        List<ParkingCluster.Event> events=Arrays.asList(event("2026-12-01","A",118,2),event("2026-12-01","B",118.00001,4),event("2026-12-02","A",118.00002,60));
        Map<String,Object> group=ParkingCluster.cluster(events,50,false,2,2).get(0);
        assertEquals(2,group.get("dayCount")); assertEquals(3,group.get("count")); assertEquals(4.0,(Double)group.get("medianMinutes"),.001);
        assertTrue(ParkingCluster.cluster(events,50,false,3,1).isEmpty());
    }
    @Test void nearestAndLegacyDifferWhenPopularGroupIsFurtherAway() {
        List<ParkingCluster.Event> events=new ArrayList<>();
        events.add(event("2026-12-01","A",118,2));events.add(event("2026-12-02","A",118,2));events.add(event("2026-12-03","A",118,2));
        events.add(event("2026-12-04","A",118.0008,2));events.add(event("2026-12-05","A",118.0005,2));
        List<Map<String,Object>> legacy=ParkingCluster.cluster(events,50,true,1,1), nearest=ParkingCluster.cluster(events,50,false,1,1);
        assertEquals(4,legacy.get(0).get("count")); assertEquals(3,nearest.get(0).get("count"));
        Collections.reverse(events);
        assertEquals(nearest,ParkingCluster.cluster(events,50,false,1,1));
    }
    @Test void mergesOverlappingJobWindowsBeforeClippingStops() {
        List<long[]> rows=ParkingAnalysisService.intersections(10,100,Arrays.asList(new long[]{0,40},new long[]{30,60},new long[]{70,120}));
        assertEquals(2,rows.size());assertArrayEquals(new long[]{10,60},rows.get(0));assertArrayEquals(new long[]{70,100},rows.get(1));
    }
    @Test void preservesOriginalTimesWithoutChangingEffectiveStatistics() {
        ParkingCluster.Event e=new ParkingCluster.Event("A",118,36.8,120000L,300000L,60000L,420000L);
        assertEquals(60000L,e.originalStartTime);assertEquals(420000L,e.originalEndTime);
        assertEquals(3.0,e.getMinutes(),.001);
        Map<String,Object> group=ParkingCluster.cluster(Collections.singletonList(e),50,false,1,1).get(0);
        assertEquals(3.0,(Double)group.get("totalMinutes"),.001);
    }

    @Test void retainsIdentifiedEventsBelowHotspotThreshold() {
        ParkingCluster.Event a=event("2026-12-01","A",118,2), b=event("2026-12-02","A",118,2), hidden=event("2026-12-01","A",119,2);
        List<Map<String,Object>> all=ParkingCluster.cluster(Arrays.asList(a,b,hidden),50,false,1,1);
        List<Map<String,Object>> visible=ParkingCluster.visibleGroups(all,2,2);
        assertEquals(1,visible.size());assertEquals("P1",a.hotspotId);assertTrue(a.hotspotVisible);
        assertEquals("U1",hidden.hotspotId);assertFalse(hidden.hotspotVisible);
        assertNotEquals(a.eventId,hidden.eventId);
        assertEquals(a.eventId,event("2026-12-01","A",118,2).eventId);
    }

}
