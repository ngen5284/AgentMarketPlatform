package com.agentmarket.backend.dto;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

public record AgentVersionDetailResponse(String id, String agentName, String version, boolean current,
                                         String description, String prompt, Map<String, Object> inputSchema,
                                         Map<String, Object> outputSchema, String requiredModel,
                                         List<String> requiredTools, boolean browserSupport, boolean mcpSupport,
                                         String packageFileName, Long packageFileSize, LocalDateTime releasedAt) { }
