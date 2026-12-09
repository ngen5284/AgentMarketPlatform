package com.agentmarket.backend.service;

import com.agentmarket.backend.dto.AgentResponse;
import com.agentmarket.backend.dto.McpAgentPackage;
import com.agentmarket.backend.exception.AgentFileException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.Locale;

@Service
public class McpPackageService {
    private final AgentService agents;

    public McpPackageService(AgentService agents) { this.agents = agents; }

    public McpAgentPackage latest(String id, Long actorId) {
        // 기존 상세 조회가 PRIVATE 권한을 먼저 검사한다. 다운로드 통계 후보는 표시하지 않는다.
        AgentResponse agent = agents.getAgent(id, actorId);
        if (!agent.isMcpSupport()) {
            throw new AgentFileException(HttpStatus.CONFLICT, "MCP를 지원하지 않는 Agent입니다.");
        }
        if (!agent.getId().matches("[a-z0-9_]{1,64}")
                || List.of("list_agents", "refresh_agents").contains(agent.getId().toLowerCase(Locale.ROOT))) {
            throw new AgentFileException(HttpStatus.CONFLICT, "Connector에서 사용할 수 없는 Agent ID입니다.");
        }
        return new McpAgentPackage(agent.getId(), agent.getAgentName(), agent.getVersion(),
                agent.getDescription(), agent.getPrompt(), agent.getInputSchema(), agent.getOutputSchema(),
                agent.getRequiredModel(), agent.getRequiredTools(), agent.isBrowserSupport(),
                true, agent.getAuthor());
    }
}
