package com.zhj.route.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.zhj.route.service.WorkLibraryService;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/work-libraries")
public class WorkLibraryController {
    private final WorkLibraryService service;
    public WorkLibraryController(WorkLibraryService service) { this.service = service; }

    @GetMapping
    public List<Map<String,Object>> list() { return service.list(); }

    @PostMapping
    public JsonNode create(@RequestBody JsonNode snapshot) { return service.create(snapshot); }

    @GetMapping("/{id}")
    public JsonNode get(@PathVariable String id) { return service.get(id); }

    @GetMapping("/{id}/snapshot")
    public JsonNode snapshot(@PathVariable String id) { return service.snapshot(id); }

    @PutMapping("/{id}/points")
    public JsonNode batch(@PathVariable String id,@RequestBody JsonNode rows){return service.batch(id,rows);}

    @PostMapping("/preview")
    public JsonNode preview(@RequestBody JsonNode work){return service.preview(work);}

    @PostMapping("/{id}/review")
    public JsonNode review(@PathVariable String id,@RequestBody JsonNode body){return service.review(id,body);}

    @PostMapping("/{id}/append")
    public JsonNode append(@PathVariable String id,@RequestBody JsonNode body){return service.append(id,body);}

    @PutMapping("/{id}/points/{point}")
    public JsonNode update(@PathVariable String id, @PathVariable String point, @RequestBody JsonNode body) {
        return service.update(id,point,body);
    }
}
