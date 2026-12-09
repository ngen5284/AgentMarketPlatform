package com.agentmarket.backend.exception;

public class AgentSearchException extends RuntimeException {
    public AgentSearchException() {
        super("sort는 latest, name, popular 중 하나여야 합니다.");
    }
}
