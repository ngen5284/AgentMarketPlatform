package com.agentmarket.backend.exception;

// 일반 정보 수정 API에서 기존 Agent 버전을 바꾸려는 요청을 거부한다.
public class AgentVersionConflictException extends RuntimeException {
    public AgentVersionConflictException() {
        super("Agent 버전은 일반 수정 API에서 변경할 수 없습니다. 새 버전 배포 기능을 이용해야 합니다.");
    }

    public AgentVersionConflictException(String message) {
        super(message);
    }
}
