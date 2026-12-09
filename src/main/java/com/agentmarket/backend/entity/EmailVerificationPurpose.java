package com.agentmarket.backend.entity;

// 이메일 인증의 용도를 구분하여 상태를 독립적으로 보관한다.
public enum EmailVerificationPurpose {
    SIGNUP,
    RESET_PASSWORD
}
