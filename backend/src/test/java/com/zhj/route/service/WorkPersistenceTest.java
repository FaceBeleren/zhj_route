package com.zhj.route.service;

import com.fasterxml.jackson.databind.*;
import com.fasterxml.jackson.databind.node.*;
import com.zhj.route.controller.WorkAnalysisController;
import org.junit.jupiter.api.*;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.util.StreamUtils;

import java.nio.charset.StandardCharsets;
import java.util.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class WorkPersistenceTest {
    final ObjectMapper json=new ObjectMapper();
    final DriverManagerDataSource ds=new DriverManagerDataSource("jdbc:h2:mem:"+UUID.randomUUID()+";MODE=MySQL;DATABASE_TO_LOWER=TRUE;DB_CLOSE_DELAY=-1");
    final JdbcTemplate db=new JdbcTemplate(ds);
    @BeforeEach void init() throws Exception {
        for(String name:Arrays.asList("work_analysis","work_library","work_od_pair")){
            String sql=StreamUtils.copyToString(new ClassPathResource("db/"+name+".sql").getInputStream(),StandardCharsets.UTF_8)
                .replace(" CHARACTER SET ascii COLLATE ascii_bin","").replace(" ENGINE=InnoDB DEFAULT CHARSET=utf8mb4","");
            for(String statement:sql.split(";"))if(!statement.trim().isEmpty())db.execute(statement);
        }
    }
    ObjectNode example(){
        ObjectNode work=json.createObjectNode();
        work.putObject("params").put("unitId","u").put("routeId","test").put("startDate","2026-11-26").put("endDate","2026-12-25").putArray("carCodes").add("car");
        work.putArray("days");work.putArray("records");
        ArrayNode ps=work.putArray("points");
        for(int i=0;i<2;i++)ps.addObject().put("name","point"+i).put("key","p"+i).put("type","unknown").put("longitude",118+i).put("latitude",36);
        ObjectNode body=json.createObjectNode();
        body.set("work",work);
        return body;
    }
    @Test void previewPromotionAndAtomicReview(){
        WorkLibraryService service=new WorkLibraryService(db,json);
        ObjectNode request=example(),work=request.with("work");
        ObjectNode p=(ObjectNode)work.path("points").get(0);
        p.put("type","collect").put("analysisPosition",true).put("analysisParent","facility:1");
        p.putArray("bins").addObject().put("liter",660).put("count",6);
        p.putObject("schedule").put("mode","interval").put("period",2).put("count",1).put("anchor","2026-11-26");
        work.withArray("records").addObject().put("eventId","a").put("parent","p0").put("location","P1")
            .put("state","manual").put("longitude",118.001).put("latitude",36);
        JsonNode first=service.preview(work).get(0);
        assertEquals(118,first.path("settings").path("longitude").asDouble());
        assertEquals("facility:1",first.path("parent").asText());
        assertEquals(0,db.queryForObject("select count(*) from zhj_work_library",Integer.class));
        request.put("newOnly",true);
        JsonNode data=service.create(request);
        String id=data.path("id").asText();
        assertEquals("p0",data.path("points").get(0).path("analysisKey").asText());
        assertThrows(IllegalArgumentException.class,()->service.create(request));
        work.put("libraryId",id);
        ObjectNode update=data.path("points").get(0).deepCopy();
        update.with("settings").put("name","edited");
        request.putArray("updates").add(update);
        request.putArray("indices").add(99);
        request.put("last",2);
        TransactionTemplate tx=new TransactionTemplate(new DataSourceTransactionManager(ds));
        assertThrows(IllegalArgumentException.class,()->tx.execute(t->service.review(id,request)));
        assertEquals(data,service.get(id));
        request.remove("indices");
        JsonNode saved=service.review(id,request).path("points").get(0).path("settings");
        assertEquals("edited",saved.path("name").asText());
        assertEquals(3960,saved.path("capacity").asInt());
        assertEquals(p.path("schedule"),saved.path("schedule"));
        assertThrows(IllegalArgumentException.class,()->service.review(id,request));
    }
    @Test void autosaveAndVersions() throws Exception {
        WorkAnalysisController service=new WorkAnalysisController(db,json);
        ObjectNode data=example();
        ObjectNode meta=data.putObject("meta").put("id","auto-session").put("auto",true).put("time",1);
        service.save("work","auto-session",data);
        meta.put("time",2);
        data.with("work").putObject("dayComparison").put("test",3);
        service.save("work","auto-session",data);
        assertEquals(data,service.get("work","auto-session"));
        assertEquals(1,service.list("work").size());
        meta.put("id","manual").put("auto",false);
        service.save("work","manual",data);
        service.save("work","manual",data);
        assertEquals(2,service.list("work").size());
    }
    @Test void reuseAndRollback(){
        WorkLibraryService service=new WorkLibraryService(db,json);
        ObjectNode request=example();
        JsonNode data=service.create(request);
        String id=data.get("id").asText();
        ArrayNode rows=(ArrayNode)data.get("points").deepCopy();
        rows.forEach(r->((ObjectNode)r.path("settings")).put("type","skip"));
        ((ObjectNode)rows.get(1)).put("revision",7);
        TransactionTemplate tx=new TransactionTemplate(new DataSourceTransactionManager(ds));
        assertThrows(IllegalArgumentException.class,()->tx.execute(s->service.batch(id,rows)));
        assertEquals(data,service.get(id));
        ((ObjectNode)rows.get(1)).put("revision",1);
        tx.execute(s->service.batch(id,rows));
        request.with("work").put("name","changed");
        JsonNode existing=service.create(request);
        assertEquals(id,existing.path("id").asText());
        assertEquals("skip",existing.at("/points/0/settings/type").asText());
        request.put("last",2).putArray("indices").add(0);
        JsonNode added=service.append(id,request);
        assertEquals(3,added.path("points").size());
        assertEquals(existing.at("/points/0"),added.at("/points/0"));
        assertThrows(IllegalArgumentException.class,()->service.append(id,request));
    }
    @Test void pauseAndResumeSharedJob() throws Exception {
        WorkOdService service=mock(WorkOdService.class);
        java.util.concurrent.CountDownLatch started=new java.util.concurrent.CountDownLatch(1);
        java.util.concurrent.CountDownLatch release=new java.util.concurrent.CountDownLatch(1);
        Set<String> completed=java.util.concurrent.ConcurrentHashMap.newKeySet();
        when(service.cached(anyList(),eq(false))).thenAnswer(call->{
            List<WorkOdService.Pair> batch=call.getArgument(0);
            List<Map<String,Object>> out=new ArrayList<>();
            for(WorkOdService.Pair p:batch)out.add(completed.contains(p.key())?Collections.emptyMap():null);
            return out;
        });
        when(service.resolve(any(),eq(false))).thenAnswer(call->{
            started.countDown();
            release.await(3,java.util.concurrent.TimeUnit.SECONDS);
            WorkOdService.Pair p=call.getArgument(0);
            completed.add(p.key());
            return Collections.emptyMap();
        });
        List<WorkOdService.Pair> pairs=new ArrayList<>();
        for(int i=0;i<4;i++){
            WorkOdService.Pair p=new WorkOdService.Pair();
            p.fromLatitude=36.;p.fromLongitude=118.;p.toLatitude=36.;p.toLongitude=119.+i;
            pairs.add(p);
        }
        WorkRoadJobs jobs=new WorkRoadJobs(db,service,json,30);
        try{
            String id=jobs.start(pairs).get("id").toString();
            assertTrue(started.await(3,java.util.concurrent.TimeUnit.SECONDS));
            jobs.change(id,true);
            Collections.reverse(pairs);
            assertEquals("paused",jobs.start(pairs).get("state"));
            release.countDown();
            for(int i=0;i<80&&completed.size()<2;i++)Thread.sleep(25);
            assertEquals(2,completed.size());
            assertEquals("paused",jobs.status(id).get("state"));
            jobs.change(id,false);
            for(int i=0;i<100&&"running".equals(jobs.status(id).get("state"));i++)Thread.sleep(25);
            assertEquals("done",jobs.status(id).get("state"));
            assertEquals(4,completed.size());
            verify(service,times(4)).resolve(any(),eq(false));
        }finally{release.countDown();jobs.close();}
    }

    @Test void reuseDirectedPairs() throws Exception {
        WorkOdService.Pair p=new WorkOdService.Pair();
        p.fromLongitude=118.;p.fromLatitude=36.;p.toLongitude=119.;p.toLatitude=37.;
        db.update("INSERT INTO zhj_work_od_pair(pair_key,from_lng,from_lat,to_lng,to_lat,distance_m,duration_s,path_json) VALUES(?,118,36,119,37,123,45,'[]')",p.key());
        RouteMapPathService paths=mock(RouteMapPathService.class);
        WorkRoadJobs jobs=new WorkRoadJobs(db,new WorkOdService(db,json,paths),json,5);
        try{
            String id=jobs.start(Arrays.asList(p,p)).get("id").toString();
            for(int i=0;i<100&&"running".equals(jobs.status(id).get("state"));i++)Thread.sleep(25);
            assertEquals("done",jobs.status(id).get("state"));
            assertEquals(1,jobs.status(id).get("reused"));
            verifyNoInteractions(paths);
        }finally{jobs.close();}
    }
}
