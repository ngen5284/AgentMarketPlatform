package com.agentmarket.backend.dto;

import com.agentmarket.backend.entity.EmailVerificationPurpose;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;

public record EmailSendCodeRequest(
        @NotBlank String email,
        @NotNull EmailVerificationPurpose purpose
) {}
