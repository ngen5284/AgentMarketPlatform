package com.agentmarket.backend.controller;

import com.agentmarket.backend.dto.EmailSendCodeRequest;
import com.agentmarket.backend.dto.EmailVerifyCodeRequest;
import com.agentmarket.backend.service.EmailVerificationService;
import com.agentmarket.backend.entity.EmailVerificationPurpose;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.Map;

@RestController
@RequestMapping("/api/auth/email")
public class EmailVerificationController {
    private final EmailVerificationService service;

    public EmailVerificationController(EmailVerificationService service) {
        this.service = service;
    }

    @PostMapping("/send-code")
    public ResponseEntity<Map<String, String>> sendCode(@Valid @RequestBody EmailSendCodeRequest request) {
        if (request.purpose() == EmailVerificationPurpose.RESET_PASSWORD) {
            service.sendResetCodePublic(request.email());
        } else {
            service.sendCode(request.email(), request.purpose());
        }
        // 계정 존재 여부와 코드는 응답에 포함하지 않는다.
        return ResponseEntity.accepted().body(Map.of("message", "인증코드 발송을 요청했습니다."));
    }

    @PostMapping("/verify-code")
    public ResponseEntity<Map<String, Object>> verifyCode(@Valid @RequestBody EmailVerifyCodeRequest request) {
        String token = service.verifyCode(request.email(), request.purpose(), request.code());
        return ResponseEntity.ok(Map.of("verified", true, "verificationToken", token));
    }
}
