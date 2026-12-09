package com.agentmarket.backend.service;

import com.agentmarket.backend.exception.ErrorResponse;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.MediaType;
import org.springframework.http.HttpMethod;
import org.springframework.security.config.Customizer;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.context.SecurityContextHolderFilter;
import com.agentmarket.backend.repository.UserRepository;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.web.cors.CorsConfiguration;
import org.springframework.web.cors.CorsConfigurationSource;
import org.springframework.web.cors.UrlBasedCorsConfigurationSource;
import tools.jackson.databind.ObjectMapper;

import java.util.Arrays;
import java.util.List;

@Configuration
public class SecurityConfiguration {
    @Bean
    PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder();
    }

    @Bean
    SecurityContextRepository securityContextRepository() {
        return new HttpSessionSecurityContextRepository();
    }

    @Bean
    SecurityFilterChain securityFilterChain(HttpSecurity http, SecurityContextRepository contexts,
                                            ObjectMapper mapper,
                                            ObjectProvider<ClientRegistrationRepository> registrations,
                                            GoogleOAuthSuccessHandler googleSuccess,
                                            GoogleOAuthFailureHandler googleFailure, UserRepository users) throws Exception {
        http.cors(Customizer.withDefaults())
            // 기본 HttpSessionCsrfTokenRepository가 상태 변경 요청을 보호한다.
            .csrf(Customizer.withDefaults())
            .securityContext(config -> config.securityContextRepository(contexts))
            .sessionManagement(config -> config.sessionCreationPolicy(SessionCreationPolicy.IF_REQUIRED)
                    .sessionFixation(fixation -> fixation.changeSessionId()))
            .authorizeHttpRequests(auth -> auth
                    .requestMatchers("/api/auth/me", "/api/auth/logout").authenticated()
                    .requestMatchers("/api/auth/**").permitAll()
                    .requestMatchers("/oauth2/authorization/google", "/login/oauth2/code/google").permitAll()
                    .requestMatchers("/api/users/me/agents").authenticated()
                    .requestMatchers("/api/users/me", "/api/users/me/password").authenticated()
                    .requestMatchers("/api/admin/**").authenticated()
                    // 공개 조회와 다운로드는 유지하고 Agent 쓰기만 로그인 필수로 바꾼다.
                    .requestMatchers(HttpMethod.GET, "/api/agents", "/api/agents/**", "/api/mcp/agents").permitAll()
                    .requestMatchers(HttpMethod.POST, "/api/agents").authenticated()
                    .requestMatchers(HttpMethod.POST, "/api/agents/{id}/versions").authenticated()
                    .requestMatchers(HttpMethod.POST, "/api/agents/{id}/reports").authenticated()
                    .requestMatchers(HttpMethod.PUT, "/api/agents/{id}").authenticated()
                    .requestMatchers(HttpMethod.DELETE, "/api/agents/{id}").authenticated()
                    .anyRequest().denyAll())
            .addFilterAfter(new AuthSessionVersionFilter(users, mapper), SecurityContextHolderFilter.class)
            .exceptionHandling(config -> config
                    .authenticationEntryPoint((request, response, exception) ->
                            writeError(mapper, response, 401, "인증이 필요합니다.", request.getRequestURI()))
                    .accessDeniedHandler((request, response, exception) ->
                            writeError(mapper, response, 403, "접근 권한이 없습니다.", request.getRequestURI())));
        if (registrations.getIfAvailable() != null) {
            // 등록 정보가 없는 로컬 환경에서는 OAuth 필터만 비활성화한다.
            http.oauth2Login(oauth -> oauth
                    .successHandler(googleSuccess)
                    .failureHandler(googleFailure));
        }
        return http.build();
    }

    private void writeError(ObjectMapper mapper, HttpServletResponse response,
                            int status, String message, String path) throws java.io.IOException {
        response.setStatus(status);
        response.setContentType(MediaType.APPLICATION_JSON_VALUE);
        response.setCharacterEncoding("UTF-8");
        mapper.writeValue(response.getOutputStream(), new ErrorResponse(status, message, path));
    }

    @Bean
    CorsConfigurationSource corsConfigurationSource(@Value("${app.cors.allowed-origins}") String allowedOrigins) {
        CorsConfiguration config = new CorsConfiguration();
        config.setAllowedOrigins(Arrays.stream(allowedOrigins.split(",")).map(String::trim)
                .filter(origin -> !origin.isEmpty()).toList());
        config.setAllowedMethods(List.of("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"));
        config.setAllowedHeaders(List.of("Content-Type", "X-CSRF-TOKEN", "X-Requested-With"));
        config.setAllowCredentials(true);
        config.setMaxAge(3600L);
        UrlBasedCorsConfigurationSource source = new UrlBasedCorsConfigurationSource();
        source.registerCorsConfiguration("/api/**", config);
        return source;
    }
}
