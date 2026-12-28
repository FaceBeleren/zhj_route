package com.zhj.route.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.MediaType;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestTemplate;

import java.util.Collections;
import java.util.HashMap;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

class ClyxVehicleDayServiceTest {
    private final FlowAnalysisService flow = mock(FlowAnalysisService.class);
    private final ClyxVehicleDayService service = new ClyxVehicleDayService(flow, new ObjectMapper(),
            "http://example.test/cloud/clyx", "tenant", "user");

    private void vehicle(String company) {
        Map<String, Object> row = new HashMap<String, Object>();
        row.put("carCode", "鲁CL0725");
        row.put("vehicleId", "car-id");
        when(flow.vehicles(company, "534", "2026-09-23", "2026-09-23"))
                .thenReturn(Collections.singletonList(row));
    }

    @ParameterizedTest
    @ValueSource(strings = {"unit", "other-company"})
    void reportReadsStringMileageAndMatchesCar(String company) {
        vehicle(company);
        RestTemplate http = (RestTemplate) ReflectionTestUtils.getField(service, "http");
        MockRestServiceServer server = MockRestServiceServer.createServer(http);
        server.expect(requestTo("http://example.test/cloud/clyx/carDailyReport/pageList.smvc?tenantId=tenant&userId=user&carId=car-id&carCode=%E9%B2%81CL0725&startTime=2026-09-23&endTime=2026-09-23&page=1&rows=10"))
                .andRespond(withSuccess("{\"rows\":[{\"carId\":\"car-id\",\"carCode\":\"鲁CL0725\",\"mileage\":\"166.34\",\"hasGps\":\"有\"}]}", MediaType.APPLICATION_JSON));
        Map<String, Object> result = service.report(company, "534", "鲁CL0725", "2026-09-23");
        assertEquals("166.34", result.get("mileageKm").toString());
        server.verify();
    }

    @ParameterizedTest
    @ValueSource(strings = {"unit", "other-company"})
    void trackUsesChinaDayAndDropsInvalidCoordinates(String company) {
        vehicle(company);
        RestTemplate http = (RestTemplate) ReflectionTestUtils.getField(service, "http");
        MockRestServiceServer server = MockRestServiceServer.createServer(http);
        server.expect(requestTo("http://example.test/cloud/clyx/gpsPosition/historyPosition.smvc?carId=car-id&startTime=1790092800000&endTime=1790179199999&stopTime=10&tenantId=tenant&userId=user"))
                .andRespond(withSuccess("{\"result\":0,\"data\":{\"hisPositions\":[{\"gpsLongitude\":118.1,\"gpsLatitude\":36.8,\"equipmentTime\":\"03:41:09\"},{\"gpsLongitude\":0,\"gpsLatitude\":0}]}}", MediaType.APPLICATION_JSON));
        Map<String, Object> result = service.track(company, "534", "鲁CL0725", "2026-09-23");
        assertEquals(1, ((java.util.List<?>) result.get("points")).size());
        assertEquals("BD09", result.get("coordinateSystem"));
        server.verify();
    }

    @Test
    void missingVehicleStillFailsBeforeQueryingExternalService() {
        when(flow.vehicles("other", "534", "2026-09-23", "2026-09-23")).thenReturn(Collections.emptyList());
        IllegalArgumentException error = assertThrows(IllegalArgumentException.class,
                () -> service.report("other", "534", "鲁CL0725", "2026-09-23"));
        assertEquals("该岗位当天没有对应车辆 ID，无法查询车辆运行数据", error.getMessage());
    }
    @Test
    void stopsPreservesEventTimesAndUsesConfigurableMinutes() {
        Map<String,Object> car = new HashMap<>(); car.put("carCode","A"); car.put("vehicleId","car-id");
        when(flow.parkingVehicles("unit","534","2026-12-08","2026-12-09")).thenReturn(Collections.singletonList(car));
        RestTemplate http = (RestTemplate) ReflectionTestUtils.getField(service,"http");
        MockRestServiceServer server = MockRestServiceServer.createServer(http);
        server.expect(requestTo("http://example.test/cloud/clyx/gpsPosition/historyPosition.smvc?carId=car-id&startTime=1796745600000&endTime=1796831999999&stopTime=2&tenantId=tenant&userId=user"))
            .andRespond(withSuccess("{\"result\":0,\"data\":{\"stopCar\":[{\"gpsLongitude\":118.1,\"gpsLatitude\":36.8,\"startTime\":1796761271000,\"endTime\":1796761541000}]}}",MediaType.APPLICATION_JSON));
        java.util.List<Map<String,Object>> rows=service.stops("unit","534","A","2026-12-09",2);
        assertEquals(1,rows.size()); assertEquals(1796761271000L,rows.get(0).get("startTime"));
        assertEquals(118.1,(Double)rows.get(0).get("longitude"),.000001); server.verify();
    }


    @Test
    void latestPositionFiltersBadFixesAndOtherVehicles() {
        String day = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Shanghai")).toString();
        Map<String, Object> car = new HashMap<>();
        car.put("vehicleId", "vehicle");
        car.put("carCode", "A");
        when(flow.vehicles("unit", "534", day, day)).thenReturn(Collections.singletonList(car));
        RestTemplate http = (RestTemplate) ReflectionTestUtils.getField(service, "http");
        MockRestServiceServer server = MockRestServiceServer.createServer(http);
        String row = "{\"carId\":\"vehicle\",\"carCode\":\"A\",\"gpsValid\":true,\"gpsSpeed\":36,\"gpsLongitude\":118.1,\"gpsLatitude\":36.8,\"equipmentTime\":1798497441000}";
        server.expect(requestTo("http://example.test/cloud/clyx/gpsPosition/gpsLastPositions.smvc?carIds=vehicle&tenantId=tenant&userId=user"))
                .andRespond(withSuccess("{\"result\":0,\"data\":[" + row + "," + row.replace("true","false")
                        + "," + row.replace("vehicle","other") + "]}", MediaType.APPLICATION_JSON));
        Map<String, Object> result = service.latestPosition("unit", "534", "A");
        java.util.List<?> points = (java.util.List<?>) result.get("points");
        assertEquals(1, points.size());
        assertEquals(36.0, ((Map<?, ?>) points.get(0)).get("speedKmh"));
        server.verify();
    }
}
