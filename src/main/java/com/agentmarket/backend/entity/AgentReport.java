package com.agentmarket.backend.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.Table;

import java.time.Instant;

@Entity
@Table(name = "agent_reports", indexes = {
        @Index(name = "idx_agent_reports_pending", columnList = "agent_id,reporter_id,status"),
        @Index(name = "idx_agent_reports_created", columnList = "created_at")
})
public class AgentReport {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    // 삭제된 Agent의 신고도 보존하도록 FK 대신 ID 스냅샷을 저장한다.
    @Column(name = "agent_id", nullable = false, length = 100, updatable = false)
    private String agentId;

    @Column(name = "reporter_id")
    private Long reporterId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 40, updatable = false)
    private AgentReportReason reason;

    @Column(length = 2000, updatable = false)
    private String description;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private AgentReportStatus status = AgentReportStatus.PENDING;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "reviewed_at")
    private Instant reviewedAt;

    @Column(name = "reviewed_by")
    private Long reviewedBy;

    protected AgentReport() {}

    public AgentReport(String agentId, Long reporterId, AgentReportReason reason, String description) {
        this.agentId = agentId;
        this.reporterId = reporterId;
        this.reason = reason;
        this.description = description;
        this.createdAt = Instant.now();
    }

    public void review(AgentReportStatus next, Long adminId) {
        if (status != AgentReportStatus.PENDING || next == AgentReportStatus.PENDING) {
            throw new IllegalStateException("신고 상태를 변경할 수 없습니다.");
        }
        status = next;
        reviewedAt = Instant.now();
        reviewedBy = adminId;
    }

    public void anonymizeReporter() { reporterId = null; }
    public void anonymizeReviewer() { reviewedBy = null; }

    public Long getId() { return id; }
    public String getAgentId() { return agentId; }
    public Long getReporterId() { return reporterId; }
    public AgentReportReason getReason() { return reason; }
    public String getDescription() { return description; }
    public AgentReportStatus getStatus() { return status; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getReviewedAt() { return reviewedAt; }
    public Long getReviewedBy() { return reviewedBy; }
}
