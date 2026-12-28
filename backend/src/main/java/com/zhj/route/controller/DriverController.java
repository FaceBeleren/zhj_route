package com.zhj.route.controller;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.zhj.route.service.ClyxVehicleDayService;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.nio.file.*;
import java.util.Collections;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/driver")
public class DriverController {
    private final ClyxVehicleDayService vehicles;
    private final ObjectMapper json;
    private final Path directory;

    public DriverController(ClyxVehicleDayService vehicles, ObjectMapper json,
            @Value("${route.driver.report-dir:${user.home}/.zhj-route/driver-reports}") String directory) {
        this.vehicles = vehicles;
        this.json = json;
        this.directory = Paths.get(directory);
    }

    @GetMapping("/positions")
    public Map<String, Object> positions(@RequestParam String unitId, @RequestParam String routeId,
                                         @RequestParam String carCode) {
        return vehicles.latestPosition(unitId, routeId, carCode);
    }

    public static class Report {
        public UUID id;
        public String routeName, routeKey, unitId, routeId, carCode, source, coord, kind, station, note;
        public Double longitude, latitude;
        public long time, fixTime, receivedAt;
        public int sequence;
    }

    // 司机反馈独立留存，不能直接写入规划绑定表。
    @PostMapping("/reports")
    public synchronized Map<String, String> report(@RequestBody Report r) throws IOException {
        if (r.id == null || r.routeName == null || r.routeName.trim().isEmpty()
                || r.routeKey == null || r.routeKey.isEmpty()
                || !("phone".equals(r.source) || "vehicle".equals(r.source))
                || !("manual".equals(r.kind) || "auto".equals(r.kind) || "extra".equals(r.kind))
                || !("bd09ll".equals(r.coord) || "wgs84".equals(r.coord) || "gcj02".equals(r.coord))
                || r.longitude == null || r.latitude == null || !(Math.abs(r.longitude) <= 180)
                || !(Math.abs(r.latitude) <= 90) || r.time <= 0 || r.fixTime <= 0
                || Math.abs(r.time - r.fixTime) > ("vehicle".equals(r.source) ? 45000 : 30000) || json.writeValueAsBytes(r).length > 8192) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "停车上报数据无效");
        }
        Files.createDirectories(directory);
        Path dest = directory.resolve(r.id + ".json");
        if (!Files.exists(dest)) {
            r.receivedAt = System.currentTimeMillis();
            Path tmp = Files.createTempFile(directory, "driver-", ".tmp");
            try {
                json.writeValue(tmp.toFile(), r);
                Files.move(tmp, dest);
            } finally {
                Files.deleteIfExists(tmp);
            }
        }
        return Collections.singletonMap("id", r.id.toString());
    }
}
