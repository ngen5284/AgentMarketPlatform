package com.agentmarket.backend.controller;

import com.agentmarket.backend.dto.PasswordResetConfirmRequest;
import com.agentmarket.backend.dto.PasswordResetSendRequest;
import com.agentmarket.backend.dto.PasswordResetVerifyRequest;
import com.agentmarket.backend.entity.EmailVerificationPurpose;
import com.agentmarket.backend.service.AccountManagementService;
import com.agentmarket.backend.service.EmailVerificationService;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

@RestController
@RequestMapping("/api/auth/password-reset")
public class PasswordResetController {
    private final EmailVerificationService email;
    private final AccountManagementService accounts;

    public PasswordResetController(EmailVerificationService email, AccountManagementService accounts) {
        this.email = email;
        this.accounts = accounts;
    }

    @PostMapping("/send-code")
    public ResponseEntity<Map<String, String>> sendCode(@Valid @RequestBody PasswordResetSendRequest request) {
        email.sendResetCodePublic(request.email());
        return ResponseEntity.accepted().body(Map.of("message",
                "해당 이메일로 재설정이 가능한 경우 인증 안내가 발송됩니다."));
    }

    @PostMapping("/verify-code")
    public Map<String, Object> verifyCode(@Valid @RequestBody PasswordResetVerifyRequest request) {
        String token = email.verifyCode(request.email(), EmailVerificationPurpose.RESET_PASSWORD, request.code());
        return Map.of("verified", true, "resetToken", token);
    }

    @PostMapping("/confirm")
    public ResponseEntity<Void> confirm(@Valid @RequestBody PasswordResetConfirmRequest request) {
        accounts.resetPassword(request);
        return ResponseEntity.noContent().build();
    }
}
