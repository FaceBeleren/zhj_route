package com.zhj.route.service;

import java.time.*;
import java.util.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.jdbc.core.JdbcTemplate;
import static org.mockito.Mockito.*;
import static org.junit.jupiter.api.Assertions.*;

class ParkingThresholdTest {
    private Map<String,Object> stop(long start,long duration) {
        Map<String,Object> row=new HashMap<>();
        row.put("longitude",118.040368); row.put("latitude",36.876155);
        row.put("startTime",start); row.put("endTime",start+duration);
        return row;
    }

    @ParameterizedTest
    @CsvSource({"1,0","2,1","5,1"})
    void includesExactMinimumAfterClippingOnce(int minutes,int upstream) throws Exception {
        String day="2026-11-27";
        LocalDateTime start=LocalDate.parse(day).atTime(5,46,4);
        long time=start.atZone(ZoneId.of("Asia/Shanghai")).toInstant().toEpochMilli();
        long limit=minutes*60000L;
        Map<String,Object> record=new HashMap<>();
        record.put("carCode","A"); record.put("startTime",start); record.put("endTime",start.plusHours(2));
        JdbcTemplate jdbc=mock(JdbcTemplate.class);
        when(jdbc.queryForList(anyString(),eq("u"),eq(534L),any(),any(),any())).thenReturn(Collections.singletonList(record));
        FlowAnalysisService flow=mock(FlowAnalysisService.class);
        when(flow.parkingVehicles("u","534",day,day)).thenReturn(Collections.singletonList(record));
        ClyxVehicleDayService clyx=mock(ClyxVehicleDayService.class);
        when(clyx.stops("u","534","A",day,upstream)).thenReturn(Arrays.asList(
            stop(time-30000,limit+30000),stop(time,limit),stop(time+600000,limit-1),stop(time+1200000,limit+1)));
        ParkingAnalysisService service=new ParkingAnalysisService(jdbc,clyx,flow);
        try {
            Map<String,Object> p=new HashMap<>();
            p.put("unitId","u"); p.put("routeId","534"); p.put("carCodes",Collections.singletonList("A"));
            p.put("startDate",day); p.put("endDate",day); p.put("scope","job");
            p.put("algorithm","nearest"); p.put("stopMinutes",minutes);
            Map<String,Object> task=service.start(p);
            for(int i=0;i<200 && task.get("result")==null;i++) {
                Thread.sleep(10); task=service.get((String)task.get("taskId"));
            }
            assertEquals("SUCCESS",task.get("status"),String.valueOf(task.get("message")));
            Map<?,?> result=(Map<?,?>)task.get("result");
            assertEquals(2,result.get("eventCount"));
            assertEquals(1,((List<?>)result.get("excludedEvents")).size());
            verify(clyx,only()).stops("u","534","A",day,upstream);
        } finally { service.close(); }
    }
}
