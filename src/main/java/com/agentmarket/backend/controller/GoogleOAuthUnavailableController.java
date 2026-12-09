package com.agentmarket.backend.controller;

import com.agentmarket.backend.exception.ErrorResponse;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class GoogleOAuthUnavailableController {
    // OAuth 클라이언트가 미설정이면 공식 필터가 동작하지 않으므로 명확한 오류를 반환한다.
    @GetMapping({"/oauth2/authorization/google", "/login/oauth2/code/google"})
    public ResponseEntity<ErrorResponse> unavailable(jakarta.servlet.http.HttpServletRequest request) {
        return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE)
                .body(new ErrorResponse(503, "Google 로그인 설정이 없습니다.", request.getRequestURI()));
    }
}
