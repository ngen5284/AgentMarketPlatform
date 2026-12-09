package com.agentmarket.backend.dto;

import com.agentmarket.backend.entity.EmailVerificationPurpose;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;

public record EmailVerifyCodeRequest(
        @NotBlank String email,
        @NotNull EmailVerificationPurpose purpose,
        @NotBlank @Pattern(regexp = "[0-9]{6}") String code
) {}
