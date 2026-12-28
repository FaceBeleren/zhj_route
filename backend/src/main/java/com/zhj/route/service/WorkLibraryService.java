package com.zhj.route.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.security.MessageDigest;
import java.time.LocalDate;
import java.util.*;

@Service
public class WorkLibraryService {
    private final JdbcTemplate db;
    private final ObjectMapper json;
    private static final List<String> TYPES = Arrays.asList("collect","station","disposal","base","fuel","wash","other","unknown","skip","none","pending");
    public WorkLibraryService(JdbcTemplate db,ObjectMapper json) {
        this.db=db;
        this.json=json;
    }

    private static void check(boolean ok,String message) {
        if(!ok) throw new IllegalArgumentException(message);
    }

    private JsonNode parse(String data) {
        try { return json.readTree(data); }
        catch(Exception e) { throw new IllegalStateException("点位库数据无法读取",e); }
    }

    private String digest(JsonNode work) {
        try {
            byte[] hash=MessageDigest.getInstance("SHA-256").digest(json.writeValueAsBytes(work));
            StringBuilder text=new StringBuilder();
            for(byte b:hash) text.append(String.format("%02x",b));
            return text.toString();
        } catch(Exception e) { throw new IllegalStateException(e); }
    }

    public List<Map<String,Object>> list() {
        return db.queryForList("SELECT id,name,unit_id,route_id,target_name,cars,date_start,date_end,created_at FROM zhj_work_library ORDER BY created_at DESC,id");
    }

    @Transactional
    public JsonNode create(JsonNode snapshot) {
        JsonNode work=snapshot.path("work"), params=work.path("params");
        check(work.path("points").isArray() && work.path("records").isArray() && params.path("carCodes").isArray()
                && params.path("carCodes").size()>0 && work.path("days").isArray(),"请选择岗位作业分析导出的 JSON 或已保存的作业方案");
        String unit=work.path("targetUnitId").asText(""),route=work.path("targetId").asText("");
        if(route.isEmpty()) route=params.path("routeId").asText("");
        if(unit.isEmpty() && route.equals(params.path("routeId").asText())) unit=params.path("unitId").asText("");
        check(!unit.isEmpty() && !route.isEmpty(),"缺少目标项目公司或岗位");
        if(!snapshot.path("separate").asBoolean()){
            List<String> existingIds=db.queryForList("SELECT id FROM zhj_work_library WHERE unit_id=? AND route_id=? ORDER BY created_at ASC,id LIMIT 1 FOR UPDATE",String.class,unit,route);
            if(!existingIds.isEmpty()){
                check(!snapshot.path("newOnly").asBoolean(),"该岗位已有点位库，请重新匹配或明确另存为独立库");
                return get(existingIds.get(0)).put("reused",true);
            }
        }
        String start=params.path("startDate").asText(),end=params.path("endDate").asText();
        try { check(!LocalDate.parse(start).isAfter(LocalDate.parse(end)),"日期范围无效"); }
        catch(java.time.DateTimeException e) { throw new IllegalArgumentException("作业日期无效"); }
        StringJoiner cars=new StringJoiner("、");
        params.path("carCodes").forEach(c->cars.add(c.asText()));
        String hash=digest(work),id=UUID.randomUUID().toString();
        db.update("INSERT INTO zhj_work_library(id,source_hash,unit_id,route_id,name,target_name,cars,date_start,date_end) "+
            "VALUES(?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE source_hash=source_hash",id,hash,unit,route,
            work.path("name").asText(work.path("sourceName").asText("作业方案")),work.path("targetName").asText(route),cars.toString(),start,end);
        String existing=db.queryForObject("SELECT id FROM zhj_work_library WHERE source_hash=? FOR UPDATE",String.class,hash);
        if(!id.equals(existing)) return get(existing).put("reused",true);
        List<ObjectNode> points=generate(work);
        check(!points.isEmpty(),"没有可生成的位置");
        db.update("INSERT INTO zhj_work_snapshot(library_id,payload) VALUES(?,?)",id,snapshot.toString());
        List<Object[]> batch=new ArrayList<>();
        for(ObjectNode p:points) {
            JsonNode settings=p.remove("settings");
            validate(settings);
            batch.add(new Object[]{UUID.randomUUID().toString(),id,batch.size()+1,p.toString(),settings.toString()});
        }
        db.batchUpdate("INSERT INTO zhj_work_point(id,library_id,seq_no,source_json,settings_json) VALUES(?,?,?,?,?)",batch);
        return get(id);
    }

    // 预览与建库调用同一个位置生成器。不创建库、快照或持久化点位。
    public JsonNode preview(JsonNode work){
        check(work.path("points").isArray() && work.path("records").isArray(),"缺少作业数据");
        return json.valueToTree(generate(work));
    }

    @Transactional
    public JsonNode review(String id,JsonNode body){
        JsonNode work=body.path("work");
        check(id.equals(work.path("libraryId").asText()),"分析与目标点位库不一致");
        db.queryForObject("SELECT id FROM zhj_work_library WHERE id=? FOR UPDATE",String.class,id);
        if(body.path("updates").size()>0)batch(id,body.get("updates"));
        if(body.path("indices").size()>0)return append(id,body);
        return get(id);
    }

    @Transactional
    public JsonNode append(String id,JsonNode body){
        Map<String,Object> row=db.queryForMap("SELECT unit_id,route_id FROM zhj_work_library WHERE id=? FOR UPDATE",id);
        JsonNode work=body.path("work"),params=work.path("params");
        String route=work.path("targetId").asText(""),unit=work.path("targetUnitId").asText("");
        if(route.isEmpty())route=params.path("routeId").asText("");
        if(unit.isEmpty()&&route.equals(params.path("routeId").asText()))unit=params.path("unitId").asText("");
        check(route.equals(row.get("route_id"))&&unit.equals(row.get("unit_id")),"岗位不一致");
        List<ObjectNode> candidates=generate(work);
        if(!body.has("indices"))return json.valueToTree(candidates);
        int seq=db.queryForObject("SELECT COALESCE(MAX(seq_no),0) FROM zhj_work_point WHERE library_id=?",Integer.class,id);
        check(seq==body.path("last").asInt(-1),"点位库已更新，请重新预览");
        Set<Integer> seen=new HashSet<>();
        for(JsonNode n:body.path("indices")){
            int i=n.asInt(-1);
            check(i>=0 && i<candidates.size() && seen.add(i),"新增位置无效");
            ObjectNode candidate=candidates.get(i);
            JsonNode settings=candidate.remove("settings");
            validate(settings);
            db.update("INSERT INTO zhj_work_point(id,library_id,seq_no,source_json,settings_json) VALUES(?,?,?,?,?)",
                UUID.randomUUID().toString(),id,++seq,candidate.toString(),settings.toString());
        }
        return get(id);
    }

    private static String suffix(int n) {
        return (n>=26?suffix(n/26-1):"")+(char)('A'+n%26);
    }

    // 同一热点中单独改挂或标黑的事件不能被其余事件覆盖。
    List<ObjectNode> generate(JsonNode work) {
        Map<String,JsonNode> parents=new LinkedHashMap<>();
        Map<String,Map<String,List<JsonNode>>> groups=new LinkedHashMap<>();
        for(JsonNode p:work.path("points")) {
            String key=p.path("key").asText("");
            check(!key.isEmpty() && !key.startsWith("@") && parents.put(key,p)==null,"岗位点标识缺失或重复");
            groups.put(key,new TreeMap<>());
        }
        Set<String> seen=new HashSet<>();
        for(JsonNode e:work.path("records")) {
            String id=e.path("eventId").asText(""),state=e.path("state").asText(""),key=e.path("parent").asText("");
            check(!id.isEmpty() && seen.add(id),"原始停车事件标识缺失或重复");
            if(Arrays.asList("skip","none","pending").contains(state)) key="@"+state;
            else check((state.isEmpty() || state.equals("auto") || state.equals("manual")) && parents.containsKey(key),"存在无效的停车归属");
            String location=e.path("location").asText("");
            if(location.isEmpty()) location="event:"+id;
            groups.computeIfAbsent(key,k->new TreeMap<>()).computeIfAbsent(location,l->new ArrayList<>()).add(e);
        }
        List<ObjectNode> result=new ArrayList<>();
        groups.forEach((key,locations)->{
            JsonNode parent=parents.get(key);
            if(locations.isEmpty()) locations.put("",Collections.emptyList());
            int index=0;
            for(Map.Entry<String,List<JsonNode>> entry:locations.entrySet()) {
                String location=entry.getKey();
                List<JsonNode> events=entry.getValue();
                String type=parent==null?key.substring(1):parent.path("type").asText("unknown");
                String label=parent==null?(type.equals("skip")?"非收运":type.equals("none")?"未归属":"待确认")+" "+location:parent.path("name").asText();
                ObjectNode source=json.createObjectNode().put("parent",key).put("parentName",label).put("location",location);
                ArrayNode eventIds=source.putArray("eventIds");
                double lng=0,lat=0;
                List<Double> durations=new ArrayList<>();
                int manual=0;
                for(JsonNode e:events) {
                    eventIds.add(e.path("eventId").asText());
                    check(validCoordinate(e),"停车坐标无效，请检查 "+label);
                    lng+=e.path("longitude").asDouble();
                    lat+=e.path("latitude").asDouble();
                    if("manual".equals(e.path("state").asText())) manual++;
                    durations.add(Math.max(0,(e.path("end").asLong()-e.path("start").asLong())/60000.0));
                }
                if(events.isEmpty()){
                    check(validCoordinate(parent),"未到访的岗位点缺少坐标："+label);
                    lng=parent.path("longitude").asDouble();
                    lat=parent.path("latitude").asDouble();
                } else {
                    lng/=events.size();
                    lat/=events.size();
                    source.put("historyLng",lng).put("historyLat",lat);
                }
                source.put("manualCount",manual);
                Collections.sort(durations);
                int n=durations.size();
                JsonNode cfg=parent==null?json.createObjectNode():parent.path("positionSettings").path(location);
                String name=cfg.path("name").asText("").trim();
                if(name.isEmpty()) name=label+(parent!=null && locations.size()>1?"-"+suffix(index):"");
                index++;
                ObjectNode settings=source.putObject("settings").put("name",name).put("type",type)
                    .put("longitude",lng).put("latitude",lat).put("radius",30)
                    .put("minutes",n==0?0:(durations.get((n-1)/2)+durations.get(n/2))/2);
                if(parent!=null) {
                    JsonNode rules=cfg.path("rules").isObject()?cfg.get("rules"):parent.get("rules");
                    if(rules!=null) settings.set("rules",rules);
                    source.put("customRules",cfg.path("rules").isObject());
                    source.set("parentBins",parent.path("bins"));
                    source.put("added",parent.path("added").asBoolean());
                    for(String k:Arrays.asList("configured","manual","useConfig","repeatVisits","registered","registeredRules"))
                        if(parent.has(k))source.set(k,parent.get(k));
                    if(type.equals("collect")){
                        double total=0;
                        for(JsonNode b:parent.path("bins")) total+=b.path("liter").asDouble()*b.path("count").asDouble();
                        boolean preset=total<=0 && parent.path("added").asBoolean();
                        if(preset)total=660*6;
                        settings.put("capacity",total/locations.size());
                        source.put("allocation",preset?"默认 660L × 6":total==0?"未配置":locations.size()>1?"按位置平分":"沿用岗位");
                    }
                }
                if(parent!=null && parent.path("schedule").isObject())settings.set("schedule",parent.get("schedule"));
                if(parent!=null && parent.path("analysisPosition").asBoolean()){
                    // 已拆成独立位置，保留人工设置与原岗位点标识，再次保存不重算中心。
                    source.put("analysisKey",key);
                    source.put("parent",parent.path("analysisParent").asText(key));
                    if(validCoordinate(parent)){
                        settings.put("longitude",parent.path("longitude").asDouble());
                        settings.put("latitude",parent.path("latitude").asDouble());
                    }
                    if(parent.path("minutes").isNumber())settings.set("minutes",parent.get("minutes"));
                    if(type.equals("collect"))settings.set("bins",parent.path("bins"));
                }
                result.add(source);
            }
        });
        return result;
    }

    private boolean validCoordinate(JsonNode p){
        double x=p.path("longitude").asDouble(),y=p.path("latitude").asDouble();
        return x!=0 && y!=0 && Math.abs(x)<=180 && Math.abs(y)<=90;
    }

    private void validate(JsonNode s){
        check(s.path("name").isTextual() && !s.get("name").asText().trim().isEmpty(),"请填写位置名称");
        check(TYPES.contains(s.path("type").asText()),"用途无效");
        check(validCoordinate(s),"规划坐标无效");
        check(s.path("radius").asDouble()>0 && s.path("minutes").asDouble(-1)>=0,"匹配半径或服务时长无效");
        if(s.has("capacity"))check(s.get("capacity").asDouble(-1)>=0,"桶容量无效");
        if(s.has("rules"))check(s.get("rules").isObject(),"作业约束无效");
    }

    public JsonNode snapshot(String id){
        return parse(db.queryForObject("SELECT payload FROM zhj_work_snapshot WHERE library_id=?",String.class,id));
    }

    public ObjectNode get(String id){
        ObjectNode data=json.valueToTree(db.queryForMap("SELECT id,name,unit_id,route_id,target_name,cars,date_start,date_end FROM zhj_work_library WHERE id=?",id));
        ArrayNode points=data.putArray("points");
        db.query("SELECT id,seq_no,revision,source_json,settings_json FROM zhj_work_point WHERE library_id=? ORDER BY seq_no",rs->{
            ObjectNode point=(ObjectNode)parse(rs.getString("source_json"));
            point.put("id",rs.getString("id")).put("seq",rs.getInt("seq_no")).put("revision",rs.getInt("revision"));
            point.set("settings",parse(rs.getString("settings_json")));
            points.add(point);
        },id);
        return data;
    }

    @Transactional
    public JsonNode batch(String id,JsonNode rows){
        check(rows.isArray() && rows.size()>0 && rows.size()<=5000,"批量修改数量无效");
        Set<String> ids=new HashSet<>();
        for(JsonNode row:rows){
            String point=row.path("id").asText();
            check(ids.add(point),"点位重复");
            updateOne(id,point,row);
        }
        return get(id);
    }

    @Transactional
    public JsonNode update(String id,String point,JsonNode body){
        updateOne(id,point,body);
        return get(id);
    }

    private void updateOne(String id,String point,JsonNode body){
        JsonNode s=body.path("settings");
        validate(s);
        int changed=db.update("UPDATE zhj_work_point SET settings_json=?,revision=revision+1 WHERE library_id=? AND id=? AND revision=?",
            s.toString(),id,point,body.path("revision").asInt());
        check(changed==1,"该位置已被其他人修改，请重新打开点位库");
    }
}
