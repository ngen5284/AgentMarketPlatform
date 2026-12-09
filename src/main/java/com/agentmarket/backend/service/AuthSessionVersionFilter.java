package com.agentmarket.backend.service;

import com.agentmarket.backend.exception.ErrorResponse;
import com.agentmarket.backend.repository.UserRepository;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import org.springframework.http.MediaType;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.filter.OncePerRequestFilter;
import tools.jackson.databind.ObjectMapper;

import java.io.IOException;

public class AuthSessionVersionFilter extends OncePerRequestFilter {
    private final UserRepository users;
    private final ObjectMapper mapper;

    public AuthSessionVersionFilter(UserRepository users, ObjectMapper mapper) {
        this.users = users;
        this.mapper = mapper;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        String path = request.getRequestURI().substring(request.getContextPath().length());
        return path.equals("/api/auth/login") || path.equals("/api/auth/csrf")
                || path.startsWith("/api/auth/password-reset/")
                || path.equals("/oauth2/authorization/google") || path.equals("/login/oauth2/code/google");
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        Authentication auth = SecurityContextHolder.getContext().getAuthentication();
        HttpSession session = request.getSession(false);
        if (session != null && auth != null && auth.isAuthenticated() && auth.getPrincipal() instanceof Long id) {
            Object issued = session.getAttribute(AuthSessionVersion.ATTRIBUTE);
            var actor = users.findById(id).orElse(null);
            boolean stale = actor == null || (issued instanceof Number number
                    ? number.longValue() != actor.getAuthVersion()
                    : actor.getAuthVersion() != 0);
            if (stale) {
                // 같은 사용자 ID의 모든 오래된 세션을 다음 요청에서 거부한다.
                session.invalidate();
                SecurityContextHolder.clearContext();
                response.setStatus(HttpServletResponse.SC_UNAUTHORIZED);
                response.setCharacterEncoding("UTF-8");
                response.setContentType(MediaType.APPLICATION_JSON_VALUE);
                mapper.writeValue(response.getOutputStream(),
                        new ErrorResponse(401, "다시 로그인해 주세요.", request.getRequestURI()));
                return;
            }
        }
        chain.doFilter(request, response);
    }
}
