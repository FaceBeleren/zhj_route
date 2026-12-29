package com.zhj.route.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.*;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class RouteMapPathServicePreviewTest {
    private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
    private final RouteMapPathService service = new RouteMapPathService(jdbc, new ObjectMapper(), false, "", "", 500, 500);

    @Test
    void driverRequestsCompleteGeometryWithoutChangingDefaultSample() {
        Map<String, Object> req = new HashMap<>();
        req.put("fromFacilityId", "123");
        req.put("toFacilityId", "456");
        req.put("fromLongitude", 118.0);
        req.put("fromLatitude", 36.0);
        req.put("toLongitude", 118.005);
        req.put("toLatitude", 36.0);
        Map<String, Object> row = new HashMap<>();
        row.put("longitude_start", 118.0);
        row.put("latitude_start", 36.0);
        row.put("longitude_end", 118.005);
        row.put("latitude_end", 36.0);
        row.put("distance", 500);
        row.put("msg_full", "{\"result\":{\"routes\":[{\"steps\":[{\"path\":\"118,36;118.001,36;118.002,36;118.003,36;118.004,36;118.005,36\"}]}]}}");
        when(jdbc.queryForList(anyString(), eq("123"), eq("456"))).thenReturn(Collections.singletonList(row));
        Map<String, Object> preview = service.preview(req);
        assertFalse(preview.containsKey("path"));
        assertEquals(5, ((List<?>) preview.get("pathSample")).size());
        req.put("includePath", true);
        Map<String, Object> result = service.preview(req);
        assertEquals("OD_CACHE", result.get("pathSource"));
        assertEquals(6, ((List<?>) result.get("path")).size());
        req.put("toLongitude", 118.8);
        assertEquals("DIRECT", service.preview(req).get("pathSource"));
    }
}
