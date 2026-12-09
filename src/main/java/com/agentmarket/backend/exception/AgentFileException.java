package com.agentmarket.backend.exception;

import org.springframework.http.HttpStatus;

// 업로드 검증, 저장, 조회 오류를 공통 응답으로 전달한다.
public class AgentFileException extends RuntimeException {
    private final HttpStatus status;

    public AgentFileException(HttpStatus status, String message) {
        super(message);
        this.status = status;
    }

    public AgentFileException(HttpStatus status, String message, Throwable cause) {
        super(message, cause);
        this.status = status;
    }

    public HttpStatus getStatus() {
        return status;
    }
}
