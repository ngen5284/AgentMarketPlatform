package com.agentmarket.backend.dto;

import com.agentmarket.backend.entity.AgentReportReason;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;

public record AgentReportCreateRequest(@NotNull AgentReportReason reason,
                                       @Size(max = 2000) String description) {}
