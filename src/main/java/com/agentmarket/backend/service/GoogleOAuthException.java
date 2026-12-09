package com.agentmarket.backend.service;

public class GoogleOAuthException extends RuntimeException {
    public enum Code {
        INVALID_IDENTITY("invalid_identity"),
        ACCOUNT_CONFLICT("account_conflict"),
        EMAIL_CHANGED("email_changed"),
        OAUTH_FAILED("oauth_failed");

        private final String value;
        Code(String value) { this.value = value; }
        public String value() { return value; }
    }

    private final Code code;

    public GoogleOAuthException(Code code) {
        super(code.value());
        this.code = code;
    }

    public Code getCode() { return code; }
}
