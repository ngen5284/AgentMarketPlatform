package com.agentmarket.backend.exception;

import org.springframework.http.HttpStatus;

// 인증 API 오류에 상태와 선택적 재시도 시간을 전달한다.
public class EmailAuthException extends RuntimeException {
    private final HttpStatus status;
    private final Long retryAfterSeconds;

    public EmailAuthException(HttpStatus status, String message) {
        this(status, message, null);
    }

    public EmailAuthException(HttpStatus status, String message, Long retryAfterSeconds) {
        super(message);
        this.status = status;
        this.retryAfterSeconds = retryAfterSeconds;
    }

    public HttpStatus getStatus() { return status; }
    public Long getRetryAfterSeconds() { return retryAfterSeconds; }
}
