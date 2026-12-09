package com.agentmarket.backend.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

public record SignupRequest(
        @NotBlank String email,
        @NotBlank @Size(min = 12, max = 72) String password,
        @NotBlank @Size(max = 80) String nickname,
        @NotBlank @Pattern(regexp = "[A-Za-z0-9_-]{43}") String verificationToken
) {}
