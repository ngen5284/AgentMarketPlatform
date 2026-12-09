package com.agentmarket.backend.dto;

import com.agentmarket.backend.entity.AgentVisibility;
import jakarta.validation.constraints.NotNull;

public record AgentVisibilityRequest(@NotNull AgentVisibility visibility) {}
