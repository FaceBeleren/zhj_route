package com.zhj.route.controller;

import com.zhj.route.algorithm.WorkOrderSeeds;
import com.zhj.route.service.WorkOdService;
import com.zhj.route.service.WorkRoadJobs;
import org.springframework.web.bind.annotation.*;
import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/work-od")
public class WorkOdController {
    private final WorkOdService service;
    private final WorkRoadJobs jobs;
    public WorkOdController(WorkOdService service,WorkRoadJobs jobs){this.service=service;this.jobs=jobs;}

    @PostMapping("/order-seeds")
    public List<int[]> orderSeeds(@RequestBody double[][] roads) {
        return WorkOrderSeeds.generate(roads);
    }

    @PostMapping("/jobs")
    public Map<String,Object> start(@RequestBody List<WorkOdService.Pair> pairs) throws Exception { return jobs.start(pairs); }
    @GetMapping("/jobs/{id}")
    public Map<String,Object> status(@PathVariable String id){return jobs.status(id);}
    @PutMapping("/jobs/{id}")
    public Map<String,Object> pause(@PathVariable String id,@RequestParam boolean pause){return jobs.change(id,pause);}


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
