package com.agentmarket.backend.service;

import com.agentmarket.backend.exception.AgentFileException;
import org.springframework.http.HttpStatus;

import java.math.BigInteger;
import java.util.Arrays;

final class AgentVersionNumber {
    private static final BigInteger MAX_PART = BigInteger.valueOf(Integer.MAX_VALUE);

    private AgentVersionNumber() { }

    static BigInteger[] parseRequested(String value) {
        // 새 입력은 선행 0을 허용하지 않으며, 각 숫자는 32비트 양수 범위로 제한한다.
        if (value == null || value.length() > 30
                || !value.matches("(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)")) {
            throw new AgentFileException(HttpStatus.BAD_REQUEST, "version은 선행 0이 없는 숫자 3단계 형식이어야 합니다.");
        }
        BigInteger[] parts = parseStored(value);
        if (Arrays.stream(parts).anyMatch(part -> part.compareTo(MAX_PART) > 0)) {
            throw new AgentFileException(HttpStatus.BAD_REQUEST, "version의 숫자 범위를 초과했습니다.");
        }
        return parts;
    }

    static BigInteger[] parseStored(String value) {
        // 과거 DB 값에는 기존 정책에서 허용된 선행 0이나 큰 숫자가 있을 수 있다.
        if (value == null || !value.matches("[0-9]+\\.[0-9]+\\.[0-9]+")) {
            throw new IllegalStateException("저장된 Agent 버전 형식이 올바르지 않습니다.");
        }
        return Arrays.stream(value.split("\\.")).map(BigInteger::new).toArray(BigInteger[]::new);
    }

    static int compare(BigInteger[] left, BigInteger[] right) {
        for (int i = 0; i < 3; i++) {
            int result = left[i].compareTo(right[i]);
            if (result != 0) return result;
        }
        return 0;
    }
}
