package com.zhj.route.controller;

import com.zhj.route.service.WorkOdService;
import org.springframework.web.bind.annotation.*;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/work-od")
public class WorkOdController {
    private final WorkOdService service;
    public WorkOdController(WorkOdService service){this.service=service;}

    @PostMapping("/cached")
    public List<Map<String,Object>> cached(@RequestBody List<WorkOdService.Pair> pairs,
            @RequestParam(defaultValue="false") boolean geometry){
        return service.cached(pairs,geometry);
    }
    @PostMapping("/resolve")
    public Map<String,Object> resolve(@RequestBody WorkOdService.Pair pair,
            @RequestParam(defaultValue="false") boolean geometry){
        return service.resolve(pair,geometry);
    }
}
