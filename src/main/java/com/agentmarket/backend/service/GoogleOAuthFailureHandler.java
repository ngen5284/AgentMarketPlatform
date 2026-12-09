package com.agentmarket.backend.service;

import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.web.authentication.AuthenticationFailureHandler;
import org.springframework.stereotype.Component;

import java.io.IOException;

@Component
public class GoogleOAuthFailureHandler implements AuthenticationFailureHandler {
    private final GoogleOAuthRedirects redirects;

    public GoogleOAuthFailureHandler(GoogleOAuthRedirects redirects) {
        this.redirects = redirects;
    }

    @Override
    public void onAuthenticationFailure(HttpServletRequest request, HttpServletResponse response,
                                        AuthenticationException exception) throws IOException, ServletException {
        fail(request, response, GoogleOAuthException.Code.OAUTH_FAILED);
    }

    public void fail(HttpServletRequest request, HttpServletResponse response,
                     GoogleOAuthException.Code code) throws IOException {
        SecurityContextHolder.clearContext();
        if (request.getSession(false) != null) {
            request.getSession(false).invalidate();
        }
        // 실패 이유는 정해진 코드만 전달하며 Google 응답이나 토큰은 URL에 넣지 않는다.
        response.sendRedirect(redirects.failure(code));
    }
}
