package com.agentmarket.backend.exception;

public class AgentVersionNotFoundException extends RuntimeException {
    public AgentVersionNotFoundException() {
        super("요청한 Agent 버전이 없습니다.");
    }
}
