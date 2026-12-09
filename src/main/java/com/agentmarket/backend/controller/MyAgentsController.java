package com.agentmarket.backend.controller;

import com.agentmarket.backend.dto.AgentSummaryResponse;
import com.agentmarket.backend.service.AgentService;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
public class MyAgentsController {
    private final AgentService agents;

    public MyAgentsController(AgentService agents) {
        this.agents = agents;
    }

    @GetMapping("/api/users/me/agents")
    public List<AgentSummaryResponse> myAgents(Authentication authentication) {
        return agents.getMyAgents((Long) authentication.getPrincipal());
    }
}
