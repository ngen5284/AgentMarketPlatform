package com.agentmarket.backend.dto;

import com.agentmarket.backend.entity.AgentReportStatus;
import jakarta.validation.constraints.NotNull;

public record AgentReportReviewRequest(@NotNull AgentReportStatus status) {}
