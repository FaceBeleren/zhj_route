package com.zhj.route.service;

import com.zhj.route.algorithm.*;
import com.zhj.route.algorithm.NestedRoutePlanner.*;
import org.springframework.stereotype.Service;
import java.util.*;

@Service
public class NestedRoutePlanningService {
    private final RouteMapPathService paths;
    public NestedRoutePlanningService(RouteMapPathService paths) { this.paths=paths; }
    public static class Request {
        public List<Node> nodes=new ArrayList<>();
        public List<Map<String,Object>> originalPoints=new ArrayList<>();
        public Map<String,Object> start, end;
        public boolean road=true;
        public boolean fixedTopLevelOrder;
        public Double departureMinutes;
        public double speedKmh=25;
    }
    public Map<String,Object> preview(Request request) {
        if(request==null || request.nodes==null || request.originalPoints==null) throw new IllegalArgumentException("缺少规划定义");
        if(!Double.isFinite(request.speedKmh) || request.speedKmh<=0 || request.speedKmh>150) throw new IllegalArgumentException("估算速度须为0至150km/h");
        if(request.departureMinutes!=null && (!Double.isFinite(request.departureMinutes) || request.departureMinutes<0 || request.departureMinutes>=1440)) throw new IllegalArgumentException("出发时间无效");
        Set<String> originals=new LinkedHashSet<>();
        for(int i=0;i<request.originalPoints.size();i++) originals.add("original-"+i);
        Set<String> seen=new HashSet<>();
        for(Node n:request.nodes) {
            if(n==null) throw new IllegalArgumentException("节点不能为空");
            if(n.originalKey!=null && !n.originalKey.isEmpty()) {
                if(!originals.contains(n.originalKey) || !seen.add(n.originalKey)) throw new IllegalArgumentException("原始业务点位引用重复或不存在");
                int index=Integer.parseInt(n.originalKey.substring(9));
                // Original business attributes and windows are retained; overlay edits do not rewrite them.
                n.point=new LinkedHashMap<>(request.originalPoints.get(index));
            }
            coordinate(n.point); windows(n.point);
            if(n.schemeWindow==null) throw new IllegalArgumentException("方案时间窗不能为空对象");
            windows(n.schemeWindow);
            if(!n.schemeWindow.isEmpty() && n.parentId!=null && !n.parentId.isEmpty()) throw new IllegalArgumentException("外层时间窗方案只能应用于顶层节点整体");
            if(n.entrances==null || n.exits==null) throw new IllegalArgumentException("候选进出口列表无效");
            for(Map<String,Object> gate:n.entrances) coordinate(gate);
            for(Map<String,Object> gate:n.exits) coordinate(gate);
        }
        if(!seen.equals(originals)) throw new IllegalArgumentException("所有原始业务点位都必须保留且只能关联一次");
        coordinate(request.start); coordinate(request.end);
        List<RoutePoint> matrixPoints=new ArrayList<>();
        matrixPoints.add(point(request.start));matrixPoints.add(point(request.end));
        for(Node n:request.nodes) {matrixPoints.add(point(n.point));for(Map<String,Object> p:n.entrances) matrixPoints.add(point(p));for(Map<String,Object> p:n.exits) matrixPoints.add(point(p));}
        Map<String,RouteMapPathService.ResolvedPath> preloaded=request.road?paths.preloadCachedDistances(matrixPoints):Collections.emptyMap();
        Map<String,Edge> cache=new HashMap<>();
        NestedRoutePlanner.Edges edges=(from,to)-> {
            String key=xy(from)+"->"+xy(to); Edge cached=cache.get(key); if(cached!=null) return cached;
            if(cache.size()>=20000) throw new IllegalArgumentException("本次道路点对超过20000，请减少候选出入口");
            RoutePoint a=point(from), b=point(to);
            double distance,minutes; List<Map<String,Object>> path; String source,durationSource;
            if(xy(from).equals(xy(to))) { distance=0;minutes=0;path=Arrays.asList(from,to);source="SAME_POINT";durationSource="SAME_POINT"; }
            else if(request.road) {
                RouteMapPathService.ResolvedPath resolved=preloaded.get(paths.pathKey(a,b));
                if(resolved==null) resolved=paths.resolve(a,b);
                if(!Arrays.asList("OD_CACHE","OD_PRELOAD","OD_PRELOAD_DISTANCE","BAIDU_ONLINE").contains(resolved.getSource()) || resolved.getDistanceMeters()==null || !Double.isFinite(resolved.getDistanceMeters()) || resolved.getDistanceMeters()<0)
                    throw new IllegalArgumentException("道路数据缺失："+name(from)+" → "+name(to)+"，未使用直线冒充道路");
                distance=resolved.getDistanceMeters(); path=resolved.getPath(); source=resolved.getSource();
                Double seconds=resolved.getDurationSeconds();
                boolean known=seconds!=null && Double.isFinite(seconds) && seconds>=0;
                minutes=known?seconds/60:distance/request.speedKmh/1000*60;
                durationSource=known?"OD_DURATION":"SPEED_ESTIMATE";
            } else {
                distance=new SingleRouteOptimizer().distance(a,b);minutes=distance/request.speedKmh/1000*60;path=Arrays.asList(from,to);source="DIRECT";durationSource="SPEED_ESTIMATE";
            }
            Map<String,Object> view=new LinkedHashMap<>(); view.put("fromFacilityName",name(from));view.put("toFacilityName",name(to));
            view.put("distance",distance);view.put("durationMinutes",minutes);view.put("path",path);view.put("pathSource",source);view.put("durationSource",durationSource);
            Edge edge=new Edge(distance,minutes,view);cache.put(key,edge); return edge;
        };
        Node root=new NestedRoutePlanner(edges,request.fixedTopLevelOrder).plan(request.nodes,request.start,request.end);
        State selected=root.states.get(0);
        List<Map<String,Object>> points=new ArrayList<>(), segments=new ArrayList<>(), selections=new ArrayList<>();
        List<Map<String,Object>> violations=new ArrayList<>();
        double clock=request.departureMinutes==null?0:request.departureMinutes;
        boolean hasWindows=false,estimated=false;
        Deque<Event> pending=new ArrayDeque<>(); pending.push(new Event(selected,false,null));
        Map<String,Object> previous=null;
        while(!pending.isEmpty()) {
            Event event=pending.pop(); State s=event.state; Node node=s.node;
            boolean leaf=s.children.isEmpty();
            Map<String,Object> location=event.actual!=null?event.actual:event.exit?s.exit:s.entrance;
            Map<String,Object> view=new LinkedHashMap<>(location);
            view.put("nodeId",node.id);view.put("event",event.actual!=null?"SERVICE":event.exit?"EXIT":"ENTER");
            view.put("facilityName",name(location));
            if(previous!=null) {
                Edge edge=edges.get(previous,location); clock+=edge.minutes;
                Map<String,Object> segment=new LinkedHashMap<>(edge.view);
                if("OD_PRELOAD_DISTANCE".equals(segment.get("pathSource"))) {
                    RouteMapPathService.ResolvedPath geometry=paths.resolve(point(previous),point(location));
                    if(geometry.getDistanceMeters()==null || !Double.isFinite(geometry.getDistanceMeters()) || Math.abs(geometry.getDistanceMeters()-edge.distance)>0.01 || "DIRECT".equals(geometry.getSource()) || geometry.getPath()==null || geometry.getPath().isEmpty())
                        throw new IllegalArgumentException("道路缓存已变化或选中路段缺少道路几何，请重新计算");
                    if("OD_DURATION".equals(segment.get("durationSource")) && (geometry.getDurationSeconds()==null || !Double.isFinite(geometry.getDurationSeconds()) || Math.abs(geometry.getDurationSeconds()/60D-edge.minutes)>0.001))
                        throw new IllegalArgumentException("道路耗时缓存已变化，请重新计算");
                    segment.put("path",geometry.getPath());segment.put("pathSource",geometry.getSource());
                }
                segment.put("order",segments.size()+1);segments.add(segment);
                if("SPEED_ESTIMATE".equals(segment.get("durationSource"))) estimated=true;
            }
            boolean check=event.actual!=null || (!event.exit && !leaf);
            if(check && !"__route__".equals(node.id)) {
                RoutePoint constraint=point(node.point);
                boolean constrained=hasWindow(node.point);hasWindows|=constrained;
                if(constrained && request.departureMinutes!=null && !FacilityTimeWindow.allowsEntry(constraint,FacilityTimeWindow.minuteOfDay(clock))) {
                    Map<String,Object> conflict=new LinkedHashMap<>(); conflict.put("nodeId",node.id);conflict.put("facilityName",name(node.point));conflict.put("arrivalMinutes",clock);conflict.put("constraints",node.point);violations.add(conflict);
                }
            }
            if(!event.exit && event.actual==null && hasWindow(node.schemeWindow)) {
                hasWindows=true;
                Map<String,Object> windowPoint=new LinkedHashMap<>(node.schemeWindow); windowPoint.put("facilityName",name(node.point));
                if(request.departureMinutes!=null && !FacilityTimeWindow.allowsEntry(point(windowPoint),FacilityTimeWindow.minuteOfDay(clock))) {
                    Map<String,Object> conflict=new LinkedHashMap<>();conflict.put("nodeId",node.id);conflict.put("facilityName",name(node.point)+"（顶层方案入场窗）");conflict.put("arrivalMinutes",clock);conflict.put("constraints",node.schemeWindow);violations.add(conflict);
                }
            }
            view.put("arrivalMinutes",request.departureMinutes==null?null:clock);
            if(event.actual!=null || event.exit && !leaf && !node.serviceAtPoint) clock+=node.serviceMinutes;
            view.put("departureMinutes",request.departureMinutes==null?null:clock);points.add(view);previous=location;
            if(!event.exit && event.actual==null) {
                Map<String,Object> choice=new LinkedHashMap<>();choice.put("nodeId",node.id);choice.put("parentId",node.parentId);choice.put("variant",s.index);choice.put("entrance",s.entrance);choice.put("exit",s.exit);selections.add(choice);
                pending.push(new Event(s,true,null));
                if(leaf) pending.push(new Event(s,false,node.point));
                else for(int i=s.children.size()-1;i>=0;i--) pending.push(new Event(s.children.get(i),false,null));
            }
        }
        List<Map<String,Object>> nodeResults=new ArrayList<>();
        for(Node n:request.nodes) {
            Map<String,Object> summary=new LinkedHashMap<>();summary.put("nodeId",n.id);summary.put("parentId",n.parentId);summary.put("originalKey",n.originalKey);summary.put("businessPoint",n.point);
            List<Map<String,Object>> variants=new ArrayList<>();
            for(State s:n.states) {
                Map<String,Object> v=new LinkedHashMap<>();v.put("variant",s.index);v.put("entrance",s.entrance);v.put("exit",s.exit);v.put("distance",s.distance);v.put("travelMinutes",s.travelMinutes);v.put("serviceMinutes",s.serviceMinutes);
                List<Map<String,Object>> children=new ArrayList<>();for(State child:s.children) {Map<String,Object> c=new LinkedHashMap<>();c.put("nodeId",child.node.id);c.put("variant",child.index);children.add(c);}v.put("children",children);variants.add(v);
            }
            summary.put("variants",variants);nodeResults.add(summary);
        }
        Map<String,Object> result=new LinkedHashMap<>();result.put("points",points);result.put("segments",segments);result.put("selections",selections);result.put("nodeResults",nodeResults);
        result.put("distance",selected.distance);result.put("travelMinutes",selected.travelMinutes);result.put("serviceMinutes",selected.serviceMinutes);result.put("durationMinutes",selected.travelMinutes+selected.serviceMinutes);
        result.put("violations",violations);result.put("hasTimeWindows",hasWindows);result.put("estimatedTravelTime",estimated);
        result.put("timeWindowStatus",!hasWindows?"NO_WINDOWS":request.departureMinutes==null?"UNVERIFIED":violations.isEmpty()?"CANDIDATE_CHECKED":"CANDIDATE_CONFLICT");
        result.put("geometryAndEntryWindowsChecked",request.road && (!hasWindows || request.departureMinutes!=null && violations.isEmpty()) && !estimated);
        result.put("executable",false);
        result.put("pendingConstraints",Arrays.asList("CAPACITY","FREQUENCY_SCHEDULING","SERVICE_WINDOW_COMPLETION"));
        result.put("validationScope","DISTANCE_TRAVEL_SERVICE_AND_ENTRY_WINDOWS_ONLY");
        result.put("displayMode",request.road?"ROAD":"DIRECT");result.put("algorithm","BOTTOM_UP_INSERTION_PORT_DP_RELOCATE");result.put("optimal",false);result.put("atomicMoveScope","TOP_LEVEL_SUBTREE");result.put("odPairs",cache.size());
        return result;
    }
    private static class Event { State state;boolean exit;Map<String,Object> actual; Event(State s,boolean exit,Map<String,Object> actual){this.state=s;this.exit=exit;this.actual=actual;} }
    private static void coordinate(Map<String,Object> p) {
        if(p==null) throw new IllegalArgumentException("缺少坐标");
        double x=number(p.get("longitude")),y=number(p.get("latitude"));
        if(!Double.isFinite(x)||!Double.isFinite(y)||x< -180||x>180||y< -90||y>90) throw new IllegalArgumentException("点位经纬度缺失或无效");
    }
    private static double number(Object value) { try { return Double.parseDouble(String.valueOf(value)); } catch(Exception ex) { return Double.NaN; } }
    private static String xy(Map<String,Object> p) {return number(p.get("longitude"))+","+number(p.get("latitude"));}
    private static String name(Map<String,Object> p) {return String.valueOf(p.getOrDefault("facilityName",p.getOrDefault("name","内部点位")));}
    private static boolean hasWindow(Map<String,Object> p) { for(String key:Arrays.asList("allowTimeBegin","allowTimeEnd","barredTimeBegin","barredTimeEnd")) if(p.get(key)!=null && !String.valueOf(p.get(key)).trim().isEmpty()) return true; return false; }
    private static void windows(Map<String,Object> p) {
        for(String key:Arrays.asList("allowTimeBegin","allowTimeEnd","barredTimeBegin","barredTimeEnd")) {
            Object value=p.get(key); if(value!=null && !String.valueOf(value).trim().isEmpty() && FacilityTimeWindow.parseClockMinutes(value)==null) throw new IllegalArgumentException("时间窗格式无效："+key);
        }
    }
    private static RoutePoint point(Map<String,Object> p) {
        String source=p.get("sourceFacilityId")==null?(p.get("facilityId")==null?null:String.valueOf(p.get("facilityId"))):String.valueOf(p.get("sourceFacilityId"));
        RoutePoint point=new RoutePoint(null,source,name(p),number(p.get("longitude")),number(p.get("latitude")),0,null,null,null,null,null,null);
        point.setTimeWindow(FacilityTimeWindow.parseClockMinutes(p.get("allowTimeBegin")),FacilityTimeWindow.parseClockMinutes(p.get("allowTimeEnd")),FacilityTimeWindow.parseClockMinutes(p.get("barredTimeBegin")),FacilityTimeWindow.parseClockMinutes(p.get("barredTimeEnd"))); return point;
    }
}
