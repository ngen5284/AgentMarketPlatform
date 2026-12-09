package com.agentmarket.backend.dto;

import java.util.List;
import java.util.Map;

/** Python Connector의 validate_agent_json 입력 계약에 맞춘 전용 다운로드 형식. */
public record McpAgentPackage(String id, String agentName, String version, String description,
                              String prompt, Map<String, Object> inputSchema, Map<String, Object> outputSchema,
                              String requiredModel, List<String> requiredTools,
                              boolean browserSupport, boolean mcpSupport, String author) { }
