package com.agentmarket.backend.dto;

import jakarta.validation.constraints.NotBlank;

public record PasswordResetSendRequest(@NotBlank String email) {}
