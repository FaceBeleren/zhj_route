package com.zhj.route.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.slf4j.LoggerFactory;

import javax.annotation.PreDestroy;
import java.util.*;
import java.util.concurrent.*;

@Service
public class WorkRoadJobs {
    private final JdbcTemplate db;
    private final WorkOdService od;
    private final ObjectMapper json;
    private final ExecutorService queue=Executors.newSingleThreadExecutor();
    private final ExecutorService workers=Executors.newFixedThreadPool(2);
    private final Set<String> active=ConcurrentHashMap.newKeySet();
    private final int spacing;
    private long next;
    public WorkRoadJobs(JdbcTemplate db,WorkOdService od,ObjectMapper json,@Value("${work.od.qps:5}") int qps){
        this.db=db; this.od=od; this.json=json;
        spacing=(int)Math.ceil(1000.0/Math.max(1,Math.min(qps,30)));
    }
    @PreDestroy
    public void close(){queue.shutdownNow();workers.shutdownNow();}

    public Map<String,Object> status(String id){
        return db.queryForMap("SELECT id,state,total,reused,done,failed FROM zhj_work_optimization WHERE id=?",id);
    }
    @EventListener(ApplicationReadyEvent.class)
    public void recover(){
        try{
            for(String id:db.queryForList("SELECT id FROM zhj_work_optimization WHERE state='running'",String.class))enqueue(id);
        }catch(Exception e){LoggerFactory.getLogger(getClass()).warn("未恢复道路任务，请检查 work_analysis.sql",e);}
    }
    public synchronized Map<String,Object> start(List<WorkOdService.Pair> pairs) throws Exception {
        if(pairs==null||pairs.isEmpty()||pairs.size()>100000)throw new IllegalArgumentException("道路数量需在 1 至 100000 之间");
        Map<String,WorkOdService.Pair> unique=new TreeMap<>();
        for(WorkOdService.Pair p:pairs){
            if(p==null)throw new IllegalArgumentException("道路点对无效");
            String key=p.key();
            if(!p.fromLatitude.equals(p.toLatitude)||!p.fromLongitude.equals(p.toLongitude))unique.put(key,p);
        }
        String id=UUID.nameUUIDFromBytes(json.writeValueAsBytes(unique.keySet())).toString();
        db.update("INSERT INTO zhj_work_optimization(id,pairs,state,total) VALUES(?,?,'running',?) ON DUPLICATE KEY UPDATE state=CASE WHEN state='paused' THEN state ELSE 'running' END",
            id,json.writeValueAsString(unique.values()),unique.size());
        Map<String,Object> state=status(id);
        if("running".equals(state.get("state")))enqueue(id);
        return state;
    }
    public synchronized Map<String,Object> change(String id,boolean pause){
        db.update("UPDATE zhj_work_optimization SET state=? WHERE id=? AND state<>'done'",pause?"paused":"running",id);
        Map<String,Object> state=status(id);
        if("running".equals(state.get("state")))enqueue(id);
        return state;
    }
    private synchronized void enqueue(String id){
        if(!active.add(id))return;
        queue.execute(()->{
            try{prepare(id);}
            catch(InterruptedException e){Thread.currentThread().interrupt();}
            catch(Exception e){
                LoggerFactory.getLogger(getClass()).warn("道路任务失败 "+id,e);
                db.update("UPDATE zhj_work_optimization SET state='error' WHERE id=? AND state='running'",id);
            }finally{
                synchronized(this){
                    active.remove(id);
                    if(!queue.isShutdown()&&"running".equals(status(id).get("state")))enqueue(id);
                }
            }
        });
    }
    private synchronized long delay(){
        long now=System.currentTimeMillis(),at=Math.max(now,next);
        next=at+spacing;
        return at-now;
    }
    private boolean fetch(WorkOdService.Pair pair) throws InterruptedException {
        Thread.sleep(delay());
        try{od.resolve(pair,false);return true;}
        catch(RuntimeException e){return false;}
    }
    private boolean checkpoint(String id,int reused,int done,int failed,String state){
        return db.update("UPDATE zhj_work_optimization SET reused=?,done=?,failed=?,state=? WHERE id=? AND state='running'",
            reused,done,failed,state,id)==1;
    }
    private void prepare(String id) throws Exception {
        String payload=db.queryForObject("SELECT pairs FROM zhj_work_optimization WHERE id=?",String.class,id);
        List<WorkOdService.Pair> pairs=Arrays.asList(json.readValue(payload,WorkOdService.Pair[].class));
        List<WorkOdService.Pair> todo=new ArrayList<>();
        for(int i=0;i<pairs.size();i+=400){
            List<WorkOdService.Pair> batch=pairs.subList(i,Math.min(i+400,pairs.size()));
            List<Map<String,Object>> hits=od.cached(batch,false);
            for(int k=0;k<hits.size();k++)if(hits.get(k)==null)todo.add(batch.get(k));
        }
        int reused=pairs.size()-todo.size(),done=0,failed=0,streak=0;
        for(int i=0;i<todo.size();i+=2){
            if(!checkpoint(id,reused,done,failed,"running"))return;
            List<Future<Boolean>> group=new ArrayList<>();
            for(WorkOdService.Pair p:todo.subList(i,Math.min(i+2,todo.size())))group.add(workers.submit(()->fetch(p)));
            for(Future<Boolean> f:group){
                if(f.get()){done++;streak=0;}
                else{failed++;streak++;}
            }
            if(streak>=6){checkpoint(id,reused,done,failed,"error");return;}
        }
        checkpoint(id,reused,done,failed,failed>0?"partial":"done");
    }
}
