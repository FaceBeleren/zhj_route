package com.zhj.route.service;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import javax.annotation.PreDestroy;
import java.sql.Timestamp;
import java.time.*;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.concurrent.*;
import java.util.concurrent.atomic.AtomicBoolean;

@Service
public class ParkingAnalysisService {
    private static final ZoneId CHINA=ZoneId.of("Asia/Shanghai");
    private final JdbcTemplate jdbc;
    private final ClyxVehicleDayService clyx;
    private final FlowAnalysisService flow;
    private final ExecutorService executor=Executors.newFixedThreadPool(2);
    private final Map<String,Task> tasks=new ConcurrentHashMap<>();
    private final Map<String,Cache> cache=Collections.synchronizedMap(new LinkedHashMap<String,Cache>(256,0.75f,true) {
        protected boolean removeEldestEntry(Map.Entry<String,Cache> e) { return size()>256; }
    });
    public ParkingAnalysisService(JdbcTemplate jdbc,ClyxVehicleDayService clyx,FlowAnalysisService flow) {
        this.jdbc=jdbc; this.clyx=clyx; this.flow=flow;
    }
    @PreDestroy public void close() { executor.shutdownNow(); }
    public Map<String,Object> start(Map<String,Object> request) {
        String unit=text(request.get("unitId")), route=text(request.get("routeId"));
        if(unit.isEmpty()) throw new IllegalArgumentException("请选择项目公司");
        LocalDate start=LocalDate.parse(text(request.get("startDate"))), end=LocalDate.parse(text(request.get("endDate")));
        long days=ChronoUnit.DAYS.between(start,end)+1;
        if(days<1 || days>62) throw new IllegalArgumentException("日期范围须为1至62天");
        if(end.isAfter(LocalDate.now(CHINA))) throw new IllegalArgumentException("结束日期不能晚于今天");
        number(request,"radius",50,5,1000); number(request,"stopMinutes",2,1,120);
        number(request,"minDays",1,1,62); number(request,"minCount",1,1,100000);
        String dailyStart=text(request.get("dailyStart")), dailyEnd=text(request.get("dailyEnd"));
        if(dailyStart.isEmpty()!=dailyEnd.isEmpty()) throw new IllegalArgumentException("每日起止时间必须同时填写");
        if(!dailyStart.isEmpty() && LocalTime.parse(dailyStart).equals(LocalTime.parse(dailyEnd))) throw new IllegalArgumentException("每日起止时间不能相同");
        String scope=text(request.get("scope")), algorithm=text(request.get("algorithm"));
        if(!Arrays.asList("job","day").contains(scope)) throw new IllegalArgumentException("分析范围不正确");
        if(!Arrays.asList("nearest","legacy").contains(algorithm)) throw new IllegalArgumentException("聚合算法不正确");
        Object selected=request.get("carCodes");
        if(!(selected instanceof List)) throw new IllegalArgumentException("请选择执行车辆");
        Set<String> allowed=new HashSet<>();
        for(Map<String,Object> car:flow.parkingVehicles(unit,route,start.toString(),end.toString())) allowed.add(text(car.get("carCode")));
        Set<String> cars=new TreeSet<>(); for(Object v:(List<?>)selected) cars.add(text(v));
        if(cars.isEmpty() || !allowed.containsAll(cars)) throw new IllegalArgumentException("所选车辆不属于该岗位统计期执行车辆");
        if(cars.size()*days>186) throw new IllegalArgumentException("每次最多查询186个车辆日，请缩短日期或减少车辆");
        synchronized(tasks) {
            tasks.entrySet().removeIf(e->!e.getValue().running() && System.currentTimeMillis()-e.getValue().created>3600000);
            if(tasks.values().stream().filter(Task::running).count()>=4) throw new IllegalStateException("停车分析任务繁忙，请稍后重试");
            while(tasks.size()>=12) {
                String oldest=tasks.values().stream().filter(t->!t.running()).min(Comparator.comparingLong(t->t.created)).map(t->t.id).orElse(null);
                if(oldest==null) break; tasks.remove(oldest);
            }
            Task task=new Task(new LinkedHashMap<>(request)); tasks.put(task.id,task);
            executor.submit(()->run(task,unit,route,start,end,cars)); return task.view();
        }
    }
    public Map<String,Object> get(String id) { return task(id).view(); }
    public Map<String,Object> cancel(String id) {
        Task t=task(id); t.cancel.set(true); if(t.running()) { t.status="CANCELLED"; t.message="已停止分析"; } return t.view();
    }
    public List<Map<String,Object>> companyVehicles(String unit, String start, String end) {
        return flow.parkingVehicles(unit,"",start,end);
    }

    /** 浏览器保存的分析可能早已超过任务有效期。只重放停车聚合，不查询车辆平台。 */
    public Map<String,Object> replay(Map<String,Object> request) {
        Object rows=request.get("events");
        if (!(rows instanceof List) || ((List<?>)rows).size()>50000) throw new IllegalArgumentException("快照事件数量无效");
        List<ParkingCluster.Event> events=new ArrayList<>();
        Set<String> seen=new HashSet<>();
        for (Object row:(List<?>)rows) {
            if (!(row instanceof Map)) throw new IllegalArgumentException("快照事件无效");
            Map<?,?> e=(Map<?,?>)row;
            String car=text(e.get("carCode"));
            double lng=Double.parseDouble(text(e.get("longitude"))),lat=Double.parseDouble(text(e.get("latitude")));
            long start=Long.parseLong(text(e.get("startTime"))),end=Long.parseLong(text(e.get("endTime")));
            if (car.isEmpty() || !(Math.abs(lng)<=180 && Math.abs(lat)<=90) || start<=0 || end<=start)
                throw new IllegalArgumentException("快照坐标或时间无效");
            ParkingCluster.Event event=new ParkingCluster.Event(car,lng,lat,start,end,
                    Long.parseLong(text(e.get("originalStartTime"))),Long.parseLong(text(e.get("originalEndTime"))));
            if (seen.add(event.eventId)) events.add(event);
        }
        Map<String,Object> result=new LinkedHashMap<>();
        result.put("groups",groupEvents(events,request));
        result.put("events",events);
        return result;
    }
    public Map<String,Object> recalculate(String id, Map<String,Object> request) {
        Task task=task(id);
        Map<String,Object> baseline=task.result;
        if(baseline==null || task.running()) throw new IllegalArgumentException("原分析尚未完成");
        Set<String> dates=readSelection(request.get("dates"), 63);
        for(String date:dates) LocalDate.parse(date);
        Set<String> ids=readSelection(request.get("eventIds"), 50000);
        long anchor=shiftAnchor(task.request);
        List<ParkingCluster.Event> events=new ArrayList<>();
        for(Object value:(List<?>)baseline.get("events")) {
            ParkingCluster.Event e=(ParkingCluster.Event)value;
            if(!ids.contains(e.eventId) && !dates.contains(viewDay(e,anchor))) {
                events.add(new ParkingCluster.Event(e.carCode,e.longitude,e.latitude,e.startTime,e.endTime,e.originalStartTime,e.originalEndTime));
            }
        }
        List<ParkingCluster.Event> supplemental=new ArrayList<>();
        for(Object value:(List<?>)baseline.get("excludedEvents")) {
            ParkingCluster.Event e=(ParkingCluster.Event)value;
            if(!dates.contains(viewDay(e,anchor))) supplemental.add(e);
        }
        List<Map<String,Object>> groups=groupEvents(events,task.request);
        Map<String,Object> result=new LinkedHashMap<>(baseline);
        result.put("events",events);
        result.put("groups",groups);
        result.put("excludedEvents",supplemental);
        result.put("eventCount",events.size());
        result.put("hotspotCount",groups.size());
        result.put("removedEventCount",((List<?>)baseline.get("events")).size()-events.size());
        return result;
    }
    private static Set<String> readSelection(Object value, int max) {
        if(!(value instanceof List) || ((List<?>)value).size()>max) throw new IllegalArgumentException("排除范围无效");
        Set<String> result=new HashSet<>();
        for(Object item:(List<?>)value) {
            if(!(item instanceof String) || ((String)item).length()>36) throw new IllegalArgumentException("排除项无效");
            result.add((String)item);
        }
        return result;
    }
    private static long shiftAnchor(Map<String,Object> request) {
        String start=text(request.get("dailyStart")), end=text(request.get("dailyEnd"));
        if(start.isEmpty() || end.isEmpty()) return 0;
        LocalTime from=LocalTime.parse(start), to=LocalTime.parse(end);
        return from.isAfter(to)?from.toSecondOfDay()/60*60000L:0;
    }
    private static String viewDay(ParkingCluster.Event event,long anchor) {
        return Instant.ofEpochMilli(event.startTime-anchor).atZone(CHINA).toLocalDate().toString();
    }
    private static List<Map<String,Object>> groupEvents(List<ParkingCluster.Event> events,Map<String,Object> request) {
        List<Map<String,Object>> all=ParkingCluster.cluster(events,number(request,"radius",50,5,1000),"legacy".equals(request.get("algorithm")),1,1);
        return ParkingCluster.visibleGroups(all,(int)number(request,"minDays",1,1,62),(int)number(request,"minCount",1,1,100000));
    }
    private Task task(String id) { Task t=tasks.get(id); if(t==null) throw new IllegalArgumentException("任务不存在或已过期，请重新分析"); return t; }
    private void run(Task t,String unit,String route,LocalDate start,LocalDate end,Set<String> cars) {
        try {
            check(t); t.status="RUNNING"; t.message="读取岗位执行时段";
            String sql="SELECT car_code AS carCode, car_start_time AS startTime, car_end_time AS endTime FROM ljszy_route_record "
                    + "WHERE been_deleted=0 AND unit_id=? " + (route.isEmpty() ? "" : "AND route_id=? ")
                    + "AND car_start_time<? AND (car_end_time>=? OR (car_end_time IS NULL AND car_start_time>=?)) ORDER BY car_start_time";
            LocalDateTime until=end.plusDays(1).atStartOfDay(), fromDate=start.atStartOfDay();
            List<Map<String,Object>> records=route.isEmpty()
                    ? jdbc.queryForList(sql,unit,until,fromDate,fromDate)
                    : jdbc.queryForList(sql,unit,Long.valueOf(route),until,fromDate,fromDate);
            Map<String,List<long[]>> windows=new TreeMap<>();
            int invalidWindows=0, fullDayWindows=0;
            for(Map<String,Object> row:records) {
                String car=text(row.get("carCode")); if(!cars.contains(car)) continue;
                long a=epoch(row.get("startTime")), b=epoch(row.get("endTime"));
                if(a<=0 || b<=a) { invalidWindows++; if(!"day".equals(t.request.get("scope")) || a<=0) continue; b=Instant.ofEpochMilli(a).atZone(CHINA).toLocalDate().plusDays(1).atStartOfDay(CHINA).toInstant().toEpochMilli(); }
                if(b-a>=86340000L) fullDayWindows++;
                for(LocalDate day=start;!day.isAfter(end);day=day.plusDays(1)) {
                    long ds=day.atStartOfDay(CHINA).toInstant().toEpochMilli(), de=ds+86400000L;
                    if(a<de && b>ds) windows.computeIfAbsent(car+"|"+day,k->new ArrayList<>()).add(new long[]{Math.max(a,ds),Math.min(b,de)});
                }
            }
            t.total=windows.size();
            List<ParkingCluster.Event> events=new ArrayList<>(); List<Map<String,Object>> coverage=new ArrayList<>(); Set<String> unique=new HashSet<>();
            List<ParkingCluster.Event> excludedEvents=new ArrayList<>();
            int supplementalFailures=0;
            boolean supplementalTruncated=false;
            int minutes=(int)number(t.request,"stopMinutes",2,1,120), invalidEvents=0;
            for(Map.Entry<String,List<long[]>> entry:windows.entrySet()) {
                check(t); String[] key=entry.getKey().split("\\|"); String car=key[0], day=key[1];
                t.message="查询 "+car+" · "+day;
                Map<String,Object> coverageRow=new LinkedHashMap<>(); coverageRow.put("carCode",car); coverageRow.put("day",day);
                try {
                    String cacheKey=unit+"|"+route+"|"+entry.getKey()+"|"+minutes;
                    Cache hit=cache.get(cacheKey); boolean cached=hit!=null && System.currentTimeMillis()-hit.time<3600000;
                    List<Map<String,Object>> raw=cached?hit.rows:clyx.stops(unit,route,car,day,minutes);
                    if(!cached) cache.put(cacheKey,new Cache(raw)); check(t);
                    List<Map<String,Object>> supplemental=raw;
                    if(minutes>1) {
                        try {
                            check(t);
                            String extraKey=unit+"|"+route+"|"+entry.getKey()+"|1";
                            Cache extra=cache.get(extraKey);
                            if(extra!=null && System.currentTimeMillis()-extra.time<3600000) supplemental=extra.rows;
                            else {
                                supplemental=clyx.stops(unit,route,car,day,1);
                                cache.put(extraKey,new Cache(supplemental));
                            }
                        } catch(CancellationException e) { throw e; }
                        catch(Exception e) { supplementalFailures++; }
                    }
                    check(t);
                    List<Map<String,Object>> candidates=new ArrayList<>(raw);
                    if(supplemental!=raw) candidates.addAll(supplemental);
                    int accepted=0;
                    List<ParkingCluster.Event> acceptedToday=new ArrayList<>();
                    Set<String> excludedToday=new HashSet<>();
                    for(int pass=0;pass<2;pass++) {
                        for(Map<String,Object> r:pass==0?raw:candidates) {
                            double lng=((Number)r.get("longitude")).doubleValue(), lat=((Number)r.get("latitude")).doubleValue();
                            long a=((Number)r.get("startTime")).longValue(), b=((Number)r.get("endTime")).longValue();
                            if(!Double.isFinite(lng)||!Double.isFinite(lat)||lng==0||lat==0||Math.abs(lng)>180||Math.abs(lat)>90||a<=0||b<=a) { if(pass==0) invalidEvents++; continue; }
                            long originalStart=a, originalEnd=b;
                            long ds=LocalDate.parse(day).atStartOfDay(CHINA).toInstant().toEpochMilli(); a=Math.max(a,ds); b=Math.min(b,ds+86400000L);
                            List<long[]> intervals="day".equals(t.request.get("scope"))?Collections.singletonList(new long[]{a,b}):intersections(a,b,entry.getValue());
                            String dailyStart=text(t.request.get("dailyStart")), dailyEnd=text(t.request.get("dailyEnd"));
                            if(!dailyStart.isEmpty()) {
                                long from=LocalTime.parse(dailyStart).toSecondOfDay()*1000L, to=LocalTime.parse(dailyEnd).toSecondOfDay()*1000L;
                                List<long[]> daily=from<to?Collections.singletonList(new long[]{ds+from,ds+to}):Arrays.asList(new long[]{ds,ds+to},new long[]{ds+from,ds+86400000L});
                                List<long[]> clipped=new ArrayList<>(); for(long[] interval:intervals) clipped.addAll(intersections(interval[0],interval[1],daily)); intervals=clipped;
                            }
                            if(b<=a) continue;
                            if(pass==1) {
                                long longest=intervals.stream().mapToLong(w->w[1]-w[0]).max().orElse(0);
                                if(longest>=minutes*60000L) continue;
                                final long candidateStart=a, candidateEnd=b;
                                boolean overlaps=acceptedToday.stream().anyMatch(e->candidateStart<e.originalEndTime && candidateEnd>e.originalStartTime);
                                if(!overlaps) {
                                    ParkingCluster.Event e=new ParkingCluster.Event(car,lng,lat,a,b,originalStart,originalEnd);
                                    e.excludedReason=longest==0?"时段外":b-a<minutes*60000L?"停车时长不足":"时段内停车时长不足";
                                    if(excludedToday.add(e.eventId)) {
                                            if(excludedEvents.size()<50000) excludedEvents.add(e);
                                            else supplementalTruncated=true;
                                        }
                                }
                                continue;
                            }
                            for(long[] interval:intervals) {
                                if(interval[1]-interval[0]<minutes*60000L) continue;
                                String signature=car+"|"+interval[0]+"|"+interval[1]+"|"+lng+"|"+lat;
                                if(unique.add(signature)) { ParkingCluster.Event e=new ParkingCluster.Event(car,lng,lat,interval[0],interval[1],originalStart,originalEnd); events.add(e); acceptedToday.add(e); accepted++; }
                            }
                        }
                    }
                    coverageRow.put("status","SUCCESS"); coverageRow.put("rawCount",raw.size()); coverageRow.put("eventCount",accepted); coverageRow.put("cached",cached);
                } catch(CancellationException e) { throw e; } catch(Exception e) {
                    coverageRow.put("status","FAILED"); coverageRow.put("message",e.getMessage());
                }
                coverage.add(coverageRow); t.completed++; t.coverage=new ArrayList<>(coverage);
                if(events.size()>50000) throw new IllegalArgumentException("停车事件超过50000条，请缩短查询范围");
            }
            check(t); t.message="正在聚合停车点";
            List<Map<String,Object>> groups=groupEvents(events,t.request);
            check(t);
            long failed=coverage.stream().filter(r->"FAILED".equals(r.get("status"))).count();
            Map<String,Object> result=new LinkedHashMap<>();
            result.put("excludedEvents",excludedEvents); result.put("supplementalFailures",supplementalFailures); result.put("supplementalTruncated",supplementalTruncated);
            result.put("groups",groups); result.put("events",events); result.put("eventCount",events.size()); result.put("hotspotCount",groups.size()); result.put("coverage",coverage);
            result.put("successfulVehicleDays",coverage.size()-failed); result.put("failedVehicleDays",failed); result.put("invalidEvents",invalidEvents); result.put("invalidWindows",invalidWindows); result.put("fullDayWindows",fullDayWindows);
            result.put("coordinateSystem","BD09"); result.put("source","CLYX_STOP_CAR"); result.put("algorithmVersion","parking-v3"); result.put("parameters",t.request);
            t.result=result;
            t.status=failed>0?(failed==coverage.size()?"FAILED":"PARTIAL"):"SUCCESS";
            t.message=windows.isEmpty()?"没有可分析的岗位执行时段":failed>0?"部分车辆日期查询失败，本次结果未覆盖全部所选数据":"分析完成";
        } catch(CancellationException e) { t.status="CANCELLED"; t.message="已停止分析"; }
        catch(Exception e) { t.status="FAILED"; t.message=e.getMessage(); }
    }
    static List<long[]> intersections(long a,long b,List<long[]> windows) {
        List<long[]> sorted=new ArrayList<>(windows); sorted.sort(Comparator.comparingLong(w->w[0])); List<long[]> result=new ArrayList<>();
        for(long[] w:sorted) {
            long x=Math.max(a,w[0]), y=Math.min(b,w[1]); if(y<=x) continue;
            if(!result.isEmpty() && x<=result.get(result.size()-1)[1]) result.get(result.size()-1)[1]=Math.max(y,result.get(result.size()-1)[1]);
            else result.add(new long[]{x,y});
        }
        return result;
    }
    private static void check(Task t) { if(t.cancel.get() || Thread.currentThread().isInterrupted()) throw new CancellationException(); }
    private static long epoch(Object v) {
        if(v instanceof Timestamp) return ((Timestamp)v).toLocalDateTime().atZone(CHINA).toInstant().toEpochMilli();
        if(v instanceof LocalDateTime) return ((LocalDateTime)v).atZone(CHINA).toInstant().toEpochMilli();
        return 0;
    }
    private static String text(Object v) { return v==null?"":String.valueOf(v).trim(); }
    private static double number(Map<String,Object> r,String key,double fallback,double min,double max) {
        double n=r.get(key)==null?fallback:Double.parseDouble(text(r.get(key)));
        if(!Double.isFinite(n)||n<min||n>max||(!"radius".equals(key)&&n!=Math.floor(n))) throw new IllegalArgumentException(key+" 参数范围不正确"); return n;
    }
    private static class Cache { final long time=System.currentTimeMillis(); final List<Map<String,Object>> rows; Cache(List<Map<String,Object>> rows) {this.rows=rows;} }
    private static class Task {
        final String id=UUID.randomUUID().toString(); final long created=System.currentTimeMillis(); final Map<String,Object> request;
        final AtomicBoolean cancel=new AtomicBoolean(); volatile String status="QUEUED",message="等待分析";
        volatile int completed,total; volatile Map<String,Object> result; volatile List<Map<String,Object>> coverage=Collections.emptyList();
        Task(Map<String,Object> request) {this.request=request;}
        boolean running() {return "QUEUED".equals(status)||"RUNNING".equals(status);}
        Map<String,Object> view() { Map<String,Object> r=new LinkedHashMap<>(); r.put("taskId",id); r.put("status",status); r.put("message",message); r.put("completed",completed); r.put("total",total); r.put("coverage",coverage); r.put("result",result); return r; }
    }
}
