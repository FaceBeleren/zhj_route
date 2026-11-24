package com.zhj.route.service;

import com.zhj.route.algorithm.NestedRoutePlanner.Node;
import com.zhj.route.algorithm.RoutePoint;
import org.junit.jupiter.api.Test;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.mockito.ArgumentMatchers.*;

class NestedRoutePlanningServiceTest {
    private Map<String,Object> p(double x) { Map<String,Object> p=new LinkedHashMap<>();p.put("longitude",x);p.put("latitude",0D);p.put("facilityName","P"+x);return p; }
    private Node n(String id,String parent,double x) { Node n=new Node();n.id=id;n.parentId=parent;n.point=p(x);return n; }
    private RouteMapPathService roads() {
        RouteMapPathService roads=mock(RouteMapPathService.class);
        when(roads.resolve(any(),any())).thenAnswer(call->{RoutePoint a=call.getArgument(0),b=call.getArgument(1);double d=Math.abs(a.getLongitude()-b.getLongitude());return new RouteMapPathService.ResolvedPath(Arrays.asList(p(a.getLongitude()),p(b.getLongitude())),d,d*60,"OD_CACHE");});return roads;
    }
    private NestedRoutePlanningService.Request request(Node... nodes) {
        NestedRoutePlanningService.Request r=new NestedRoutePlanningService.Request();r.nodes=new ArrayList<>(Arrays.asList(nodes));r.start=p(0);r.end=p(5);r.departureMinutes=360D;return r;
    }
    @SuppressWarnings("unchecked") private List<Map<String,Object>> rows(Object value) {return (List<Map<String,Object>>)value;}
    @Test void comparesAllGatePairsAndIncludesInternalCostExactlyOnce() {
        Node area=n("area",null,2),child=n("child","area",2);child.serviceMinutes=7;
        area.entrances=Arrays.asList(p(1),p(4));area.exits=Arrays.asList(p(1),p(4));
        Map<String,Object> result=new NestedRoutePlanningService(roads()).preview(request(area,child));
        Map<String,Object> selected=rows(result.get("selections")).stream().filter(s->"area".equals(s.get("nodeId"))).findFirst().get();
        assertEquals(1D,((Map<?,?>)selected.get("entrance")).get("longitude"));assertEquals(4D,((Map<?,?>)selected.get("exit")).get("longitude"));
        assertEquals(5D,result.get("distance"));assertEquals(5D,result.get("travelMinutes"));assertEquals(7D,result.get("serviceMinutes"));
        assertEquals(5D,rows(result.get("segments")).stream().mapToDouble(s->((Number)s.get("distance")).doubleValue()).sum());
        assertEquals(4,rows(rows(result.get("nodeResults")).get(0).get("variants")).size());
        assertEquals(369D,rows(result.get("points")).stream().filter(s->"child".equals(s.get("nodeId")) && "EXIT".equals(s.get("event"))).findFirst().get().get("departureMinutes"));
    }
    @Test void workHappensAtTaskCoordinateBeforeDrivingToExit() {
        Node task=n("task",null,2);task.entrances=Collections.singletonList(p(1));task.exits=Collections.singletonList(p(4));task.serviceMinutes=7;
        Map<String,Object> result=new NestedRoutePlanningService(roads()).preview(request(task));
        Map<String,Object> work=rows(result.get("points")).stream().filter(e->"SERVICE".equals(e.get("event"))).findFirst().get();
        assertEquals(362D,work.get("arrivalMinutes"));assertEquals(369D,work.get("departureMinutes"));
        Map<String,Object> exit=rows(result.get("points")).stream().filter(e->"task".equals(e.get("nodeId")) && "EXIT".equals(e.get("event"))).findFirst().get();
        assertEquals(371D,exit.get("arrivalMinutes"));assertEquals(12D,result.get("durationMinutes"));
        Node region=n("region",null,2),child=n("child","region",3);region.serviceAtPoint=true;region.serviceMinutes=9;
        result=new NestedRoutePlanningService(roads()).preview(request(region,child));assertEquals(9D,result.get("serviceMinutes"));
        assertEquals(376D,rows(result.get("points")).get(rows(result.get("points")).size()-1).get("departureMinutes"));
    }
    @Test void arbitraryDepthAndCyclesAreHandledWithoutFlatteningDuringSearch() {
        List<Node> nodes=new ArrayList<>();for(int i=0;i<100;i++) nodes.add(n("n"+i,i==0?null:"n"+(i-1),1));
        NestedRoutePlanningService.Request r=request();r.nodes=nodes;
        Map<String,Object> result=new NestedRoutePlanningService(roads()).preview(r);
        assertEquals(100,rows(result.get("nodeResults")).size());assertEquals(101,rows(result.get("selections")).size());
        nodes.get(0).parentId="n99";assertThrows(IllegalArgumentException.class,()->new NestedRoutePlanningService(roads()).preview(r));
    }
    @Test void topLevelMovementKeepsSubtreeContiguousAndRetainsChildWindow() {
        Node area=n("area",null,1),child=n("child","area",2),other=n("other",null,3);
        child.point.put("allowTimeEnd","05:00");area.schemeWindow.put("allowTimeBegin","06:00");
        NestedRoutePlanningService.Request r=request(area,other,child);r.fixedTopLevelOrder=true;
        Map<String,Object> result=new NestedRoutePlanningService(roads()).preview(r);
        assertEquals("CANDIDATE_CONFLICT",result.get("timeWindowStatus"));assertEquals(false,result.get("executable"));
        assertEquals("child",rows(result.get("violations")).get(0).get("nodeId"));
        List<String> visits=new ArrayList<>();for(Map<String,Object> event:rows(result.get("points"))) if("SERVICE".equals(event.get("event"))) visits.add((String)event.get("nodeId"));
        assertEquals(Arrays.asList("child","other"),visits);
        r.nodes=Arrays.asList(other,area,child);result=new NestedRoutePlanningService(roads()).preview(r);visits.clear();
        for(Map<String,Object> event:rows(result.get("points"))) if("SERVICE".equals(event.get("event"))) visits.add((String)event.get("nodeId"));
        assertEquals(Arrays.asList("other","child"),visits);
    }
    @Test void originalReferencesCannotDisappearDuplicateOrLoseWindows() {
        Node original=n("original",null,1);original.originalKey="original-0";original.point.put("allowTimeEnd","23:59");
        NestedRoutePlanningService.Request r=request(original);Map<String,Object> source=p(1);source.put("allowTimeEnd","05:00");r.originalPoints=Collections.singletonList(source);
        assertEquals("CANDIDATE_CONFLICT",new NestedRoutePlanningService(roads()).preview(r).get("timeWindowStatus"));
        r.nodes=Collections.emptyList();assertThrows(IllegalArgumentException.class,()->new NestedRoutePlanningService(roads()).preview(r));
        Node duplicate=n("duplicate",null,2);duplicate.originalKey="original-0";r.nodes=Arrays.asList(original,duplicate);assertThrows(IllegalArgumentException.class,()->new NestedRoutePlanningService(roads()).preview(r));
    }
    @Test void unavailableRoadAndUnverifiedWindowsNeverBecomeExecutable() {
        RouteMapPathService paths=mock(RouteMapPathService.class);
        when(paths.resolve(any(),any())).thenReturn(new RouteMapPathService.ResolvedPath(Collections.emptyList(),null,null,"DIRECT"));
        assertThrows(IllegalArgumentException.class,()->new NestedRoutePlanningService(paths).preview(request(n("a",null,1))));
        Node a=n("a",null,1);a.point.put("allowTimeBegin","08:30");NestedRoutePlanningService.Request r=request(a);r.departureMinutes=null;
        Map<String,Object> result=new NestedRoutePlanningService(roads()).preview(r);assertEquals("UNVERIFIED",result.get("timeWindowStatus"));assertEquals(false,result.get("executable"));
        r.road=false;assertEquals(false,new NestedRoutePlanningService(roads()).preview(r).get("executable"));
    }
    @Test void reusesDistanceMatrixAndFetchesOnlySelectedRoadGeometry() {
        RouteMapPathService roads=roads();
        when(roads.pathKey(any(),any())).thenAnswer(call->{RoutePoint a=call.getArgument(0),b=call.getArgument(1);return a.getLongitude()+":"+b.getLongitude();});
        Map<String,RouteMapPathService.ResolvedPath> matrix=new HashMap<>();
        for(double a:new double[]{0,1,5}) for(double b:new double[]{0,1,5}) if(a!=b) {
            double d=Math.abs(a-b);matrix.put(a+":"+b,new RouteMapPathService.ResolvedPath(Collections.emptyList(),d,d*60,"OD_PRELOAD_DISTANCE"));
        }
        when(roads.preloadCachedDistances(anyList())).thenReturn(matrix);
        Map<String,Object> result=new NestedRoutePlanningService(roads).preview(request(n("task",null,1)));
        assertEquals(5D,result.get("distance"));
        assertTrue(rows(result.get("segments")).stream().filter(e->((Number)e.get("distance")).doubleValue()>0).allMatch(e->"OD_CACHE".equals(e.get("pathSource")) && !rows(e.get("path")).isEmpty()));
        verify(roads,times(1)).preloadCachedDistances(anyList());verify(roads,times(2)).resolve(any(),any());
    }
    @Test void invalidCoordinatesWindowsAndNestedOuterSchemeAreRejected() {
        Node a=n("a",null,Double.NaN);assertThrows(IllegalArgumentException.class,()->new NestedRoutePlanningService(roads()).preview(request(a)));
        a.point=p(1);a.point.put("allowTimeBegin","25:00");assertThrows(IllegalArgumentException.class,()->new NestedRoutePlanningService(roads()).preview(request(a)));
        a.point=p(1);Node child=n("b","a",2);child.schemeWindow.put("allowTimeBegin","08:00");assertThrows(IllegalArgumentException.class,()->new NestedRoutePlanningService(roads()).preview(request(a,child)));
    }
}
