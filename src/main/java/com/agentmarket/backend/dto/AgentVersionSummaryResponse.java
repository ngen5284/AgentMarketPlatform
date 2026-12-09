package com.agentmarket.backend.dto;

import java.time.LocalDateTime;

public record AgentVersionSummaryResponse(String version, boolean current, LocalDateTime releasedAt,
                                          String packageFileName, Long packageFileSize) { }
