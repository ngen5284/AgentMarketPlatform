package com.agentmarket.backend.service;

import com.agentmarket.backend.dto.AgentReportCreateRequest;
import com.agentmarket.backend.dto.AgentReportResponse;
import com.agentmarket.backend.entity.AgentReport;
import com.agentmarket.backend.entity.AgentReportStatus;
import com.agentmarket.backend.exception.AgentFileException;
import com.agentmarket.backend.exception.AgentNotFoundException;
import com.agentmarket.backend.exception.AgentReportConflictException;
import com.agentmarket.backend.repository.AgentReportRepository;
import com.agentmarket.backend.repository.AgentRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

@Service
public class AgentReportService {
    private final AgentReportRepository reports;
    private final AgentRepository agents;
    private final AgentAccessPolicy access;

    public AgentReportService(AgentReportRepository reports, AgentRepository agents, AgentAccessPolicy access) {
        this.reports = reports;
        this.agents = agents;
        this.access = access;
    }

    @Transactional
    public AgentReportResponse create(String agentId, AgentReportCreateRequest request, Long actorId) {
        var actor = access.requireUserForUpdate(actorId);
        // 같은 Agent의 동시 신고를 직렬화한다. 삭제와도 같은 행 잠금을 공유한다.
        var agent = agents.findByIdForUpdate(agentId).orElseThrow(() -> new AgentNotFoundException(agentId));
        access.requireVisible(agent, actor.getId());
        if (reports.existsByAgentIdAndReporterIdAndStatus(agentId, actor.getId(), AgentReportStatus.PENDING)) {
            throw new AgentReportConflictException("처리 대기 중인 신고가 이미 있습니다.");
        }
        return AgentReportResponse.from(reports.saveAndFlush(
                new AgentReport(agentId, actor.getId(), request.reason(), request.description())));
    }

    @Transactional(readOnly = true)
    public List<AgentReportResponse> list(AgentReportStatus status, Long actorId) {
        access.requireAdmin(actorId);
        var result = status == null ? reports.findAllByOrderByCreatedAtDescIdDesc()
                : reports.findByStatusOrderByCreatedAtDescIdDesc(status);
        return result.stream().map(AgentReportResponse::from).toList();
    }

    @Transactional
    public AgentReportResponse review(Long reportId, AgentReportStatus status, Long actorId) {
        var admin = access.requireAdminForUpdate(actorId);
        if (status == AgentReportStatus.PENDING) {
            throw new AgentFileException(HttpStatus.BAD_REQUEST, "처리 상태는 RESOLVED 또는 REJECTED여야 합니다.");
        }
        var report = reports.findByIdForUpdate(reportId)
                .orElseThrow(() -> new AgentFileException(HttpStatus.NOT_FOUND, "신고를 찾을 수 없습니다."));
        if (report.getStatus() != AgentReportStatus.PENDING) {
            throw new AgentReportConflictException("이미 처리된 신고입니다.");
        }
        report.review(status, admin.getId());
        return AgentReportResponse.from(reports.saveAndFlush(report));
    }
}
