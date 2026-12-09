package com.agentmarket.backend.service;

import com.agentmarket.backend.dto.UserResponse;
import com.agentmarket.backend.repository.UserRepository;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.client.authentication.OAuth2AuthenticationToken;
import org.springframework.security.oauth2.core.oidc.user.OidcUser;
import org.springframework.security.web.authentication.AuthenticationSuccessHandler;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.stereotype.Component;

import java.io.IOException;
import java.util.List;

@Component
public class GoogleOAuthSuccessHandler implements AuthenticationSuccessHandler {
    private final GoogleOAuthAccountService accounts;
    private final GoogleOAuthFailureHandler failures;
    private final GoogleOAuthRedirects redirects;
    private final SecurityContextRepository contexts;
    private final UserRepository users;

    public GoogleOAuthSuccessHandler(GoogleOAuthAccountService accounts, GoogleOAuthFailureHandler failures,
                                     GoogleOAuthRedirects redirects, SecurityContextRepository contexts,
                                     UserRepository users) {
        this.accounts = accounts;
        this.failures = failures;
        this.redirects = redirects;
        this.contexts = contexts;
        this.users = users;
    }

    @Override
    public void onAuthenticationSuccess(HttpServletRequest request, HttpServletResponse response,
                                        Authentication authentication) throws IOException, ServletException {
        if (!(authentication instanceof OAuth2AuthenticationToken oauth)
                || !"google".equals(oauth.getAuthorizedClientRegistrationId())
                || !(oauth.getPrincipal() instanceof OidcUser oidc)) {
            failures.fail(request, response, GoogleOAuthException.Code.INVALID_IDENTITY);
            return;
        }
        UserResponse user;
        try {
            // Spring Security가 검증한 ID 토큰의 claim만 계정 생성·조회에 사용한다.
            user = accounts.resolve(oidc.getIdToken());
        } catch (GoogleOAuthException exception) {
            failures.fail(request, response, exception.getCode());
            return;
        }
        Authentication applicationAuth = UsernamePasswordAuthenticationToken.authenticated(
                user.id(), null, List.of(new SimpleGrantedAuthority("ROLE_" + user.role().name())));
        SecurityContext context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(applicationAuth);
        SecurityContextHolder.setContext(context);
        request.getSession(true).setMaxInactiveInterval(24 * 60 * 60);
        request.getSession(false).setAttribute(AuthSessionVersion.ATTRIBUTE,
                users.findById(user.id()).orElseThrow().getAuthVersion());
        contexts.saveContext(context, request, response);
        response.sendRedirect(redirects.success());
    }
}
