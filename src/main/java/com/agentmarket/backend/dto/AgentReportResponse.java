package com.agentmarket.backend.dto;

import com.agentmarket.backend.entity.AgentReport;
import com.agentmarket.backend.entity.AgentReportReason;
import com.agentmarket.backend.entity.AgentReportStatus;

import java.time.Instant;

public record AgentReportResponse(Long id, String agentId, Long reporterId, AgentReportReason reason,
                                  String description, AgentReportStatus status, Instant createdAt,
                                  Instant reviewedAt, Long reviewedBy) {
    public static AgentReportResponse from(AgentReport report) {
        return new AgentReportResponse(report.getId(), report.getAgentId(), report.getReporterId(),
                report.getReason(), report.getDescription(), report.getStatus(), report.getCreatedAt(),
                report.getReviewedAt(), report.getReviewedBy());
    }
}
