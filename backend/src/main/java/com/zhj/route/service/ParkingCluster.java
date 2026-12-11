package com.zhj.route.service;

import java.time.*;
import java.util.*;
import java.util.stream.Collectors;

/** 停车事件聚合，保留每次事件及日期证据。 */
public final class ParkingCluster {
    public static class Event {
        public String carCode, day, eventId, hotspotId;
        public boolean hotspotVisible;
        public String excludedReason;
        public double longitude, latitude;
        public long startTime, endTime;
        public long originalStartTime, originalEndTime;
        public Event(String car, double lng, double lat, long start, long end) {
            this(car,lng,lat,start,end,start,end);
        }
        public Event(String car, double lng, double lat, long start, long end, long originalStart, long originalEnd) {
            carCode=car; longitude=lng; latitude=lat; startTime=start; endTime=end;
            originalStartTime=originalStart; originalEndTime=originalEnd;
            eventId=UUID.nameUUIDFromBytes((car+"|"+start+"|"+end+"|"+lng+"|"+lat).getBytes(java.nio.charset.StandardCharsets.UTF_8)).toString();
            day=Instant.ofEpochMilli(start).atZone(ZoneId.of("Asia/Shanghai")).toLocalDate().toString();
        }
        public double getMinutes() { return (endTime-startTime)/60000.0; }
    }
    private static class Group {
        double longitude, latitude;
        List<Event> events=new ArrayList<>();
        Group(Event e) { longitude=e.longitude; latitude=e.latitude; }
        void add(Event e) {
            int n=events.size();
            longitude=(longitude*n+e.longitude)/(n+1); latitude=(latitude*n+e.latitude)/(n+1);
            events.add(e);
        }
        void recenter() {
            longitude=events.stream().mapToDouble(e->e.longitude).average().orElse(longitude);
            latitude=events.stream().mapToDouble(e->e.latitude).average().orElse(latitude);
        }
    }
    public static double distance(double a, double b, double c, double d) {
        double x=Math.toRadians(d-b), y=Math.toRadians(c-a);
        double h=Math.sin(x/2)*Math.sin(x/2)+Math.cos(Math.toRadians(b))*Math.cos(Math.toRadians(d))*Math.sin(y/2)*Math.sin(y/2);
        return 6371000*2*Math.asin(Math.sqrt(Math.max(0,Math.min(1,h))));
    }
    public static List<Map<String,Object>> cluster(List<Event> source, double radius, boolean legacy, int minDays, int minCount) {
        List<Event> events=new ArrayList<>(source);
        events.sort(Comparator.comparingLong((Event e)->e.startTime).thenComparing(e->e.carCode)
                .thenComparingDouble(e->e.longitude).thenComparingDouble(e->e.latitude));
        List<Group> groups=new ArrayList<>();
        for(Event e:events) {
            Group best=null; double nearest=Double.MAX_VALUE;
            for(Group g:groups) {
                double dist=distance(e.longitude,e.latitude,g.longitude,g.latitude);
                if(dist<radius && (best==null || (legacy ? g.events.size()>best.events.size() : dist<nearest))) { best=g; nearest=dist; }
            }
            if(best==null) { best=new Group(e); groups.add(best); }
            best.add(e);
        }
        if(!legacy) {
            // 初分组后按最近中心重新分配；不强行合并两个已经形成的热点。
            for(int pass=0;pass<8;pass++) {
                Map<Event,Group> owners=new IdentityHashMap<>();
                for(Group g:groups) for(Event e:g.events) owners.put(e,g);
                List<List<Event>> buckets=new ArrayList<>();
                for(Group g:groups) buckets.add(new ArrayList<>());
                boolean changed=false;
                for(Event e:events) {
                    int best=-1; double nearest=radius;
                    for(int i=0;i<groups.size();i++) {
                        Group g=groups.get(i); double dist=distance(e.longitude,e.latitude,g.longitude,g.latitude);
                        if(dist<nearest) { nearest=dist; best=i; }
                    }
                    if(best<0) { Group g=new Group(e); groups.add(g); buckets.add(new ArrayList<>()); best=groups.size()-1; }
                    buckets.get(best).add(e);
                    if(owners.get(e)!=groups.get(best)) changed=true;
                }
                for(int i=groups.size()-1;i>=0;i--) {
                    Group g=groups.get(i); g.events=buckets.get(i);
                    if(g.events.isEmpty()) groups.remove(i); else g.recenter();
                }
                if(!changed) break;
            }
        }
        List<Map<String,Object>> result=new ArrayList<>();
        for(Group g:groups) {
            Set<String> days=new TreeSet<>(), cars=new TreeSet<>();
            for(Event e:g.events) { days.add(e.day); cars.add(e.carCode); }
            if(days.size()<minDays || g.events.size()<minCount) continue;
            List<Double> minutes=g.events.stream().map(Event::getMinutes).sorted().collect(Collectors.toList());
            int n=minutes.size();
            double median=n%2==1?minutes.get(n/2):(minutes.get(n/2-1)+minutes.get(n/2))/2;
            double max=g.events.stream().mapToDouble(e->distance(e.longitude,e.latitude,g.longitude,g.latitude)).max().orElse(0);
            Map<String,Object> row=new LinkedHashMap<>();
            row.put("longitude",g.longitude); row.put("latitude",g.latitude);
            row.put("count",n); row.put("dayCount",days.size()); row.put("days",days); row.put("cars",cars);
            row.put("averageMinutes",minutes.stream().mapToDouble(Double::doubleValue).average().orElse(0));
            row.put("medianMinutes",median); row.put("totalMinutes",minutes.stream().mapToDouble(Double::doubleValue).sum());
            row.put("maxRadiusMeters",max); row.put("dispersed",max>radius); row.put("events",g.events);
            result.add(row);
        }
        result.sort(Comparator.<Map<String,Object>>comparingInt(r->(Integer)r.get("dayCount")).reversed()
                .thenComparing(Comparator.comparingInt((Map<String,Object> r)->(Integer)r.get("count")).reversed()));
        for(int i=0;i<result.size();i++) result.get(i).put("id","P"+(i+1));
        return result;
    }
    /** 仅过滤热点列表，所有原始事件继续保留身份与分组，供日期视角使用。 */
    public static List<Map<String,Object>> visibleGroups(List<Map<String,Object>> all, int minDays, int minCount) {
        List<Map<String,Object>> visible=new ArrayList<>(); int hidden=0;
        for(Map<String,Object> group:all) {
            boolean qualifies=((Number)group.get("dayCount")).intValue()>=minDays && ((Number)group.get("count")).intValue()>=minCount;
            String id=qualifies?"P"+(visible.size()+1):"U"+(++hidden);
            group.put("id",id);
            for(Object value:(List<?>)group.get("events")) {
                Event event=(Event)value; event.hotspotId=id; event.hotspotVisible=qualifies;
            }
            if(qualifies)visible.add(group);
        }
        return visible;
    }
    private ParkingCluster() {}
}
