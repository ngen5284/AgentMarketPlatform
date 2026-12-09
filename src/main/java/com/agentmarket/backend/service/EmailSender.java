package com.agentmarket.backend.service;

import com.agentmarket.backend.entity.EmailVerificationPurpose;

public interface EmailSender {
    void ensureConfigured();
    void send(String email, EmailVerificationPurpose purpose, String code);
}
