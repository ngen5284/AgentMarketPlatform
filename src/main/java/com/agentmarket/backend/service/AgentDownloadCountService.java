package com.agentmarket.backend.service;

import com.agentmarket.backend.repository.AgentRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Service
public class AgentDownloadCountService {
    private final AgentRepository agents;

    public AgentDownloadCountService(AgentRepository agents) {
        this.agents = agents;
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public void increment(String agentId) {
        // 읽기-수정-저장 대신 DB의 단일 UPDATE로 동시 요청을 누락 없이 누적한다.
        if (agents.incrementDownloadCount(agentId) != 1) {
            throw new IllegalStateException("다운로드 통계 대상 Agent를 찾을 수 없습니다.");
        }
    }
}
