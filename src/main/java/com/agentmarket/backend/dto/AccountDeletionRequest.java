package com.agentmarket.backend.dto;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;

public record AccountDeletionRequest(@NotBlank @Pattern(regexp = "DELETE_MY_ACCOUNT") String confirmation,
                                     String password) {}
