package com.agentmarket.backend.service;

import com.agentmarket.backend.exception.AccountAuthException;
import org.springframework.http.HttpStatus;

import java.nio.charset.StandardCharsets;

final class PasswordPolicy {
    private PasswordPolicy() {}

    static void validate(String password) {
        if (password == null || password.isBlank() || password.length() < 12 || password.length() > 72
                || password.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw new AccountAuthException(HttpStatus.BAD_REQUEST,
                    "비밀번호는 12~72자이고 UTF-8 기준 72바이트 이하여야 합니다.");
        }
    }
}
