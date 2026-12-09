package com.agentmarket.backend.controller;

import com.agentmarket.backend.dto.AgentReportResponse;
import com.agentmarket.backend.dto.AgentReportReviewRequest;
import com.agentmarket.backend.dto.AgentResponse;
import com.agentmarket.backend.dto.AgentVisibilityRequest;
import com.agentmarket.backend.entity.AgentReportStatus;
import com.agentmarket.backend.service.AgentReportService;
import com.agentmarket.backend.service.AgentService;
import jakarta.validation.Valid;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
public class AdminAgentController {
    private final AgentService agents;
    private final AgentReportService reports;

    public AdminAgentController(AgentService agents, AgentReportService reports) {
        this.agents = agents;
        this.reports = reports;
    }

    @PatchMapping("/api/admin/agents/{id}/visibility")
    public AgentResponse changeVisibility(@PathVariable String id,
            @Valid @RequestBody AgentVisibilityRequest request, Authentication authentication) {
        return agents.changeVisibility(id, request.visibility(), (Long) authentication.getPrincipal());
    }

    @GetMapping("/api/admin/agent-reports")
    public List<AgentReportResponse> list(@RequestParam(required = false) AgentReportStatus status,
            Authentication authentication) {
        return reports.list(status, (Long) authentication.getPrincipal());
    }

    @PatchMapping("/api/admin/agent-reports/{reportId}")
    public AgentReportResponse review(@PathVariable Long reportId,
            @Valid @RequestBody AgentReportReviewRequest request, Authentication authentication) {
        return reports.review(reportId, request.status(), (Long) authentication.getPrincipal());
    }
}
