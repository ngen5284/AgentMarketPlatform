package com.agentmarket.backend.repository;

import com.agentmarket.backend.entity.AgentReport;
import com.agentmarket.backend.entity.AgentReportStatus;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;

public interface AgentReportRepository extends JpaRepository<AgentReport, Long> {
    @Modifying(flushAutomatically = true)
    @Query("update AgentReport report set report.reporterId = null where report.reporterId = :userId")
    int anonymizeReporter(@Param("userId") Long userId);

    @Modifying(flushAutomatically = true)
    @Query("update AgentReport report set report.reviewedBy = null where report.reviewedBy = :userId")
    int anonymizeReviewer(@Param("userId") Long userId);
    boolean existsByAgentIdAndReporterIdAndStatus(String agentId, Long reporterId, AgentReportStatus status);

    List<AgentReport> findAllByOrderByCreatedAtDescIdDesc();
    List<AgentReport> findByStatusOrderByCreatedAtDescIdDesc(AgentReportStatus status);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select report from AgentReport report where report.id = :id")
    Optional<AgentReport> findByIdForUpdate(@Param("id") Long id);
}
