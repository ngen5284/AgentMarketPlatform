package com.agentmarket.backend.controller;

import com.agentmarket.backend.dto.McpAgentPackage;
import com.agentmarket.backend.service.McpPackageService;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.ObjectMapper;

import java.nio.charset.StandardCharsets;

@RestController
@RequestMapping("/api/agents")
public class McpPackageController {
    private final McpPackageService packages;
    private final ObjectMapper mapper;

    public McpPackageController(McpPackageService packages, ObjectMapper mapper) {
        this.packages = packages;
        this.mapper = mapper;
    }

    @GetMapping("/{id}/mcp-package")
    public ResponseEntity<byte[]> download(@PathVariable String id, Authentication authentication) throws Exception {
        Long actorId = authentication != null && authentication.getPrincipal() instanceof Long userId ? userId : null;
        McpAgentPackage agent = packages.latest(id, actorId);
        byte[] body = mapper.writeValueAsBytes(agent);
        return ResponseEntity.ok()
                .contentType(new MediaType("application", "json", StandardCharsets.UTF_8))
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        ContentDisposition.attachment().filename("agent.json").build().toString())
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .contentLength(body.length)
                .body(body);
    }
}
