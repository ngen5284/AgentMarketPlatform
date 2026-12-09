package com.agentmarket.backend.service;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

import java.net.URI;
import java.util.Arrays;
import java.util.Set;
import java.util.stream.Collectors;

@Component
public class GoogleOAuthRedirects {
    private final String success;
    private final String failure;

    public GoogleOAuthRedirects(
            @Value("${app.oauth.frontend-success-url}") String success,
            @Value("${app.oauth.frontend-failure-url}") String failure,
            @Value("${app.cors.allowed-origins}") String allowedOrigins) {
        Set<String> allowed = Arrays.stream(allowedOrigins.split(","))
                .map(String::trim).collect(Collectors.toSet());
        this.success = validate(success, allowed);
        this.failure = validate(failure, allowed);
    }

    private String validate(String configured, Set<String> allowed) {
        URI uri;
        try {
            uri = URI.create(configured);
        } catch (IllegalArgumentException exception) {
            throw new IllegalStateException("OAuth 프론트엔드 이동 주소 설정이 올바르지 않습니다.");
        }
        String origin = uri.getScheme() + "://" + uri.getRawAuthority();
        boolean safeScheme = "https".equals(uri.getScheme())
                || ("http".equals(uri.getScheme()) && "localhost".equals(uri.getHost()));
        if (!safeScheme || uri.getHost() == null || uri.getUserInfo() != null
                || uri.getRawQuery() != null || uri.getRawFragment() != null
                || !allowed.contains(origin)) {
            throw new IllegalStateException("OAuth 프론트엔드 이동 주소가 허용된 Origin에 속하지 않습니다.");
        }
        return uri.toASCIIString();
    }

    public String success() { return success; }
    public String failure(GoogleOAuthException.Code code) {
        return failure + "?error=" + code.value();
    }
}
