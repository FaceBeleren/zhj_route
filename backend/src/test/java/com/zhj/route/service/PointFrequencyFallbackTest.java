package com.zhj.route.service;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.util.ReflectionTestUtils;
import java.util.HashMap;
import java.util.Map;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;
import static com.zhj.route.service.SelectedPointsOnceTest.map;

class PointFrequencyFallbackTest {
    private final FlowAnalysisService service = new FlowAnalysisService(mock(JdbcTemplate.class), new ObjectMapper());

    private Map<String, Object> frequency(Map<String, Object> history, Object period, Object count) {
        Map<String, Object> result = new HashMap<>();
        ReflectionTestUtils.invokeMethod(service, "applyPointFrequency", result, history,
                map("bindingPeriod", period, "bindingCollectCount", count), 33024L, true);
        return result;
    }

    @Test void validHistoryAlwaysWinsOverBinding() {
        Map<String, Object> result = frequency(map("frequencyPeriod", 2, "frequencyCollectCount", 1), "4", 1);
        assertEquals("HISTORICAL_SCHEDULE", result.get("frequencySource"));
        assertEquals(2, result.get("frequencyPeriod"));
        assertEquals(33024L, result.get("frequencyPeriodId"));
    }

    @Test void missingOrInvalidHistoryFallsBackPerPoint() {
        for (Map<String, Object> history : java.util.Arrays.asList(
                null, map("frequencyPeriod", null, "frequencyCollectCount", 0),
                map("frequencyPeriod", 1, "frequencyCollectCount", 2))) {
            Map<String, Object> result = frequency(history, "4", 1);
            assertEquals("ROUTE_BINDING", result.get("frequencySource"));
            assertEquals(4, result.get("frequencyPeriod"));
            assertEquals(1, result.get("frequencyCollectCount"));
            assertFalse(result.containsKey("frequencyPeriodId"));
        }
    }

    @Test void bothMissingLeaveDefaultToFrontend() {
        Map<String, Object> result = frequency(null, null, 0);
        assertEquals("DEFAULT", result.get("frequencySource"));
        assertFalse(result.containsKey("frequencyPeriod"));
    }

    @Test void zeroCollectionsIsValidAndDoesNotFallBack() {
        Map<String, Object> result = frequency(map("frequencyPeriod", 2, "frequencyCollectCount", 0), "1", 1);
        assertEquals("HISTORICAL_SCHEDULE", result.get("frequencySource"));
        assertEquals(0, result.get("frequencyCollectCount"));
    }
}
