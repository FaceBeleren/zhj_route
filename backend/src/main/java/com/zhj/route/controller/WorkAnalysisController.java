package com.zhj.route.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.io.IOException;
import java.util.*;

@RestController
@RequestMapping("/api/work-analyses")
public class WorkAnalysisController {
    private final JdbcTemplate db;
    private final ObjectMapper json;
    public WorkAnalysisController(JdbcTemplate db,ObjectMapper json){this.db=db;this.json=json;}

    private void check(String kind,String id){
        if(!Arrays.asList("work","plan").contains(kind)||!id.matches("[a-zA-Z0-9_-]{1,100}"))
            throw new IllegalArgumentException("分析版本无效");
    }

    @GetMapping("/{kind}")
    public List<JsonNode> list(@PathVariable String kind){
        check(kind,"index");
        return db.query("SELECT meta FROM zhj_work_analysis_version WHERE kind=? ORDER BY saved_ms DESC",
            (rs,i)->{
                try{return json.readTree(rs.getString(1));}
                catch(IOException e){throw new IllegalStateException(e);}
            },kind);
    }

    @GetMapping("/{kind}/{id}")
    public JsonNode get(@PathVariable String kind,@PathVariable String id) throws IOException {
        check(kind,id);
        return json.readTree(db.queryForObject("SELECT payload FROM zhj_work_analysis_version WHERE kind=? AND version_id=?",String.class,kind,id));
    }

    @PutMapping("/{kind}/{id}")
    @Transactional(rollbackFor=Exception.class)
    public JsonNode save(@PathVariable String kind,@PathVariable String id,@RequestBody JsonNode data) throws IOException {
        check(kind,id);
        JsonNode p=kind.equals("work")?data.path("work").path("params"):data.path("source").path("task").path("result").path("parameters");
        if(!id.equals(data.path("meta").path("id").asText())||!p.path("carCodes").isArray()
            ||p.path("carCodes").size()==0||!p.hasNonNull("startDate")||!p.hasNonNull("endDate"))
            throw new IllegalArgumentException("缺少原分析车辆或日期");
        ObjectNode m=data.path("meta").deepCopy();
        List<String> cars=new ArrayList<>();
        p.path("carCodes").forEach(v->cars.add(v.asText()));
        Collections.sort(cars);
        String unit=p.path("unitId").asText(""),route=p.path("routeId").asText("");
        String start=p.get("startDate").asText(),end=p.get("endDate").asText();
        String key=UUID.nameUUIDFromBytes(json.writeValueAsBytes(Arrays.asList(unit,route,cars,start,end))).toString();
        m.put("unitId",unit).put("routeId",route).put("startDate",start).put("endDate",end).put("cars",String.join("、",cars));
        db.update("INSERT INTO zhj_work_analysis(id,unit_id,route_id,cars,date_start,date_end) VALUES(?,?,?,?,?,?) ON DUPLICATE KEY UPDATE id=id",
            key,unit,route,String.join("、",cars),start,end);
        // 不覆盖其他人的历史版本，原样重传幂等。
        db.update("INSERT INTO zhj_work_analysis_version(kind,version_id,analysis_id,saved_ms,meta,payload) VALUES(?,?,?,?,?,?) ON DUPLICATE KEY UPDATE version_id=version_id",
            kind,id,key,m.path("time").asLong(),m.toString(),data.toString());
        if(id.startsWith("auto-") && m.path("auto").asBoolean()){
            db.update("UPDATE zhj_work_analysis_version SET payload=?,meta=?,saved_ms=? WHERE kind=? AND version_id=? AND analysis_id=? AND saved_ms<?",
                data.toString(),m.toString(),m.path("time").asLong(),kind,id,key,m.path("time").asLong());
        }
        if(!get(kind,id).equals(data))throw new IllegalArgumentException("已有同编号的不同版本，请另存");
        return m;
    }
}
