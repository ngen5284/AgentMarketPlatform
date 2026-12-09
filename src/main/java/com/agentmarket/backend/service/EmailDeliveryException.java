package com.agentmarket.backend.service;

// SMTP 전달 여부가 확정되지 않은 실패와 확실한 미발송을 구분한다.
public class EmailDeliveryException extends RuntimeException {
    private final boolean uncertain;

    public EmailDeliveryException(boolean uncertain) {
        super("이메일 발송에 실패했습니다.");
        this.uncertain = uncertain;
    }

    public boolean isUncertain() { return uncertain; }
}
