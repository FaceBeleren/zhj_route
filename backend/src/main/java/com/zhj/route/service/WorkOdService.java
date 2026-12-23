package com.zhj.route.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.zhj.route.algorithm.RoutePoint;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import java.util.*;

@Service
public class WorkOdService {
    public static class Pair {
        public String fromPointId,toPointId;
        public Double fromLongitude,fromLatitude,toLongitude,toLatitude;

        String key(){
            if(!valid(fromLongitude,fromLatitude)||!valid(toLongitude,toLatitude))
                throw new IllegalArgumentException("作业位置坐标无效");
            return "bd09-driving-3:"+fromLongitude+","+fromLatitude+">"+toLongitude+","+toLatitude;
        }
        private boolean valid(Double x,Double y){
            return x!=null&&y!=null&&x!=0&&y!=0&&Math.abs(x)<=180&&Math.abs(y)<=90;
        }
        RoutePoint point(boolean start){
            // 不传正式设施 ID，禁止写入 ljszy_odpair_pool。
            return new RoutePoint(null,null,null,start?fromLongitude:toLongitude,start?fromLatitude:toLatitude,
                null,null,null,null,null,null,"WORK");
        }
    }
    private final JdbcTemplate db;
    private final ObjectMapper json;
    private final RouteMapPathService paths;
    private final Object[] locks=new Object[64];

    public WorkOdService(JdbcTemplate db,ObjectMapper json,RouteMapPathService paths){
        this.db=db;
        this.json=json;
        this.paths=paths;
        Arrays.setAll(locks,i->new Object());
    }

    public List<Map<String,Object>> cached(List<Pair> pairs,boolean geometry){
        if(pairs==null||pairs.size()>(geometry?80:500))throw new IllegalArgumentException("点对数量超限");
        List<String> keys=new ArrayList<>();
        for(Pair p:pairs){
            if(p==null)throw new IllegalArgumentException("作业点对无效");
            keys.add(p.key());
        }
        if(keys.isEmpty())return Collections.emptyList();
        String sql="SELECT pair_key,distance_m,duration_s"+(geometry?",path_json":"")+
            " FROM zhj_work_od_pair WHERE pair_key IN ("+String.join(",",Collections.nCopies(keys.size(),"?"))+")";
        Map<String,Map<String,Object>> found=new HashMap<>();
        db.query(sql,rs->{
            Map<String,Object> cost=new HashMap<>();
            cost.put("meters",rs.getDouble("distance_m"));
            cost.put("seconds",rs.getDouble("duration_s"));
            if(geometry){
                try{cost.put("path",json.readTree(rs.getString("path_json")));}
                catch(java.io.IOException e){throw new IllegalStateException("作业道路折线损坏",e);}
            }
            found.put(rs.getString("pair_key"),cost);
        },keys.toArray());
        List<Map<String,Object>> result=new ArrayList<>();
        for(String key:keys)result.add(found.get(key));
        return result;
    }

    public Map<String,Object> resolve(Pair p,boolean geometry){
        String key=p.key();
        synchronized(locks[Math.floorMod(key.hashCode(),locks.length)]){
            Map<String,Object> hit=cached(Collections.singletonList(p),geometry).get(0);
            if(hit!=null)return hit;
            RouteMapPathService.ResolvedPath path=paths.resolveWithoutCache(p.point(true),p.point(false));
            Double meters=path.getDistanceMeters(),seconds=path.getDurationSeconds();
            if(!"BAIDU_ONLINE".equals(path.getSource())||meters==null||seconds==null||
                !(meters>0&&seconds>0)||path.getPath().size()<2)
                throw new IllegalArgumentException("百度道路暂不可用，未缓存直线结果");
            String data;
            try{data=json.writeValueAsString(path.getPath());}
            catch(java.io.IOException e){throw new IllegalStateException("无法保存道路折线",e);}
            db.update("INSERT INTO zhj_work_od_pair(pair_key,from_point_id,to_point_id,from_lng,from_lat,to_lng,to_lat,distance_m,duration_s,path_json) "+
                "VALUES(?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE pair_key=pair_key",
                key,p.fromPointId,p.toPointId,p.fromLongitude,p.fromLatitude,p.toLongitude,p.toLatitude,meters,seconds,data);
            return cached(Collections.singletonList(p),geometry).get(0);
        }
    }
}
