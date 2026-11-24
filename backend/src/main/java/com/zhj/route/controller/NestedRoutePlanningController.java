package com.zhj.route.controller;
import com.zhj.route.service.NestedRoutePlanningService;
import org.springframework.web.bind.annotation.*;
import java.util.Map;
@RestController
@RequestMapping("/api/optimize/nested")
public class NestedRoutePlanningController {
    private final NestedRoutePlanningService service;
    public NestedRoutePlanningController(NestedRoutePlanningService service) { this.service=service; }
    @PostMapping("/preview")
    public Map<String,Object> preview(@RequestBody NestedRoutePlanningService.Request request) { return service.preview(request); }
}
