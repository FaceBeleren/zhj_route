package com.zhj.route.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class WorkOdServiceTest {
    WorkOdService.Pair edge(){
        WorkOdService.Pair p=new WorkOdService.Pair();
        p.fromLongitude=118.1;p.fromLatitude=36.2;p.toLongitude=118.2;p.toLatitude=36.2;
        p.fromPointId="A";p.toPointId="B";
        return p;
    }
    @Test void identity(){
        WorkOdService.Pair a=edge(),b=edge();
        assertNull(a.point(true).getSourceFacilityId());
        assertNull(a.point(true).getFacilityId());
        b.fromLongitude=a.toLongitude;b.toLongitude=a.fromLongitude;
        assertNotEquals(a.key(),b.key());
        b=edge();b.fromLongitude+=.000001;
        assertNotEquals(a.key(),b.key());
        b.toLatitude=Double.NaN;
        assertThrows(IllegalArgumentException.class,b::key);
    }
    @Test void noDirectWrite(){
        RouteMapPathService paths=mock(RouteMapPathService.class);
        JdbcTemplate db=mock(JdbcTemplate.class);
        WorkOdService service=new WorkOdService(db,new ObjectMapper(),paths);
        when(paths.resolveWithoutCache(any(),any())).thenReturn(
            new RouteMapPathService.ResolvedPath(Collections.emptyList(),null,null,"DIRECT"));
        assertThrows(IllegalArgumentException.class,()->service.resolve(edge(),true));
        verify(db,never()).update(anyString(),any(Object[].class));
    }
}
