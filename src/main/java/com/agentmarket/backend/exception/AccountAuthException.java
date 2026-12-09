package com.agentmarket.backend.exception;

import org.springframework.http.HttpStatus;

public class AccountAuthException extends RuntimeException {
    private final HttpStatus status;

    public AccountAuthException(HttpStatus status, String message) {
        super(message);
        this.status = status;
    }

    public HttpStatus getStatus() { return status; }
}
