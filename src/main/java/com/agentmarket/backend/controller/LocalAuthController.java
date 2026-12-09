package com.agentmarket.backend.controller;

import com.agentmarket.backend.dto.LoginRequest;
import com.agentmarket.backend.dto.SignupRequest;
import com.agentmarket.backend.dto.UserResponse;
import com.agentmarket.backend.entity.User;
import com.agentmarket.backend.service.LocalAccountService;
import com.agentmarket.backend.service.AuthSessionVersion;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.validation.Valid;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseCookie;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.time.Duration;
import java.util.Map;

@RestController
@RequestMapping("/api/auth")
public class LocalAuthController {
    private final LocalAccountService accounts;
    private final SecurityContextRepository contexts;
    private final String cookieSameSite;
    private final boolean cookieSecure;

    public LocalAuthController(LocalAccountService accounts, SecurityContextRepository contexts,
                               @Value("${server.servlet.session.cookie.same-site:lax}") String cookieSameSite,
                               @Value("${server.servlet.session.cookie.secure:false}") boolean cookieSecure) {
        this.accounts = accounts;
        this.contexts = contexts;
        this.cookieSameSite = cookieSameSite;
        this.cookieSecure = cookieSecure;
    }

    @PostMapping("/signup")
    public ResponseEntity<UserResponse> signup(@Valid @RequestBody SignupRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).body(accounts.signup(request));
    }

    @PostMapping("/login")
    public UserResponse login(@Valid @RequestBody LoginRequest input,
                              HttpServletRequest request, HttpServletResponse response) {
        User user = accounts.login(input.email(), input.password());
        // 수동 인증에서는 세션 ID 변경과 SecurityContext 저장을 명시적으로 수행한다.
        if (request.getSession(false) != null) {
            request.changeSessionId();
        } else {
            request.getSession(true);
        }
        request.getSession(false).setMaxInactiveInterval(24 * 60 * 60);
        request.getSession(false).setAttribute(AuthSessionVersion.ATTRIBUTE, user.getAuthVersion());
        Authentication authentication = UsernamePasswordAuthenticationToken.authenticated(
                user.getId(), null, java.util.List.of(new SimpleGrantedAuthority("ROLE_" + user.getRole().name())));
        SecurityContext context = SecurityContextHolder.createEmptyContext();
        context.setAuthentication(authentication);
        SecurityContextHolder.setContext(context);
        contexts.saveContext(context, request, response);
        return UserResponse.from(user);
    }

    @GetMapping("/me")
    public UserResponse me(Authentication authentication) {
        return accounts.currentUser((Long) authentication.getPrincipal());
    }

    @PostMapping("/logout")
    public ResponseEntity<Void> logout(HttpServletRequest request, HttpServletResponse response) {
        if (request.getSession(false) != null) {
            request.getSession(false).invalidate();
        }
        SecurityContextHolder.clearContext();
        ResponseCookie expired = ResponseCookie.from("JSESSIONID", "").path("/")
                .httpOnly(true).secure(cookieSecure || request.isSecure()).sameSite(cookieSameSite)
                .maxAge(Duration.ZERO).build();
        response.addHeader(HttpHeaders.SET_COOKIE, expired.toString());
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/csrf")
    public Map<String, String> csrf(CsrfToken token) {
        return Map.of("headerName", token.getHeaderName(), "token", token.getToken());
    }
}
