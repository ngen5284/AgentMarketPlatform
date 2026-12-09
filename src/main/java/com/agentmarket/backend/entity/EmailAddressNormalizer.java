package com.agentmarket.backend.entity;

import java.util.Locale;

// 저장과 조회에 동일한 이메일 정규화 규칙을 적용한다.
public final class EmailAddressNormalizer {
    private EmailAddressNormalizer() {
    }

    public static String normalize(String email) {
        if (email == null || email.isBlank()) {
            throw new IllegalArgumentException("이메일은 필수입니다.");
        }
        String normalized = email.trim().toLowerCase(Locale.ROOT);
        if (normalized.length() > 320) {
            throw new IllegalArgumentException("이메일은 최대 320자까지 입력할 수 있습니다.");
        }
        return normalized;
    }
}
