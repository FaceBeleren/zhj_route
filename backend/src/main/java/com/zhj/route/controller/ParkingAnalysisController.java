package com.zhj.route.controller;
import com.zhj.route.service.ParkingAnalysisService;
import org.springframework.web.bind.annotation.*;
import java.util.Map;
@RestController
@RequestMapping("/api/parking-analysis")
public class ParkingAnalysisController {
    private final ParkingAnalysisService service;
    public ParkingAnalysisController(ParkingAnalysisService service) {this.service=service;}
    @GetMapping("/vehicles")
    public java.util.List<Map<String,Object>> vehicles(@RequestParam String unitId, @RequestParam String startDate, @RequestParam String endDate) {
        return service.companyVehicles(unitId,startDate,endDate);
    }
    @PostMapping("/replay")
    public Map<String,Object> replay(@RequestBody Map<String,Object> request) { return service.replay(request); }
    @PostMapping("/tasks") public Map<String,Object> start(@RequestBody Map<String,Object> request) {return service.start(request);}
    @GetMapping("/tasks/{id}") public Map<String,Object> get(@PathVariable String id) {return service.get(id);}
    @PostMapping("/tasks/{id}/recalculate") public Map<String,Object> recalculate(@PathVariable String id, @RequestBody Map<String,Object> request) {return service.recalculate(id,request);}
    @PostMapping("/tasks/{id}/cancel") public Map<String,Object> cancel(@PathVariable String id) {return service.cancel(id);}
}
