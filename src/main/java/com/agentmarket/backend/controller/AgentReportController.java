package com.agentmarket.backend.controller;

import com.agentmarket.backend.dto.AgentReportCreateRequest;
import com.agentmarket.backend.dto.AgentReportResponse;
import com.agentmarket.backend.service.AgentReportService;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class AgentReportController {
    private final AgentReportService reports;

    public AgentReportController(AgentReportService reports) {
        this.reports = reports;
    }

    @PostMapping("/api/agents/{id}/reports")
    public ResponseEntity<AgentReportResponse> create(@PathVariable String id,
            @Valid @RequestBody AgentReportCreateRequest request, Authentication authentication) {
        var response = reports.create(id, request, (Long) authentication.getPrincipal());
        return ResponseEntity.status(201).body(response);
    }
}
