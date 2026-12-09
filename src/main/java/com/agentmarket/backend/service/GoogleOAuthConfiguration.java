package com.agentmarket.backend.service;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Condition;
import org.springframework.context.annotation.ConditionContext;
import org.springframework.context.annotation.Conditional;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.type.AnnotatedTypeMetadata;
import org.springframework.security.config.oauth2.client.CommonOAuth2Provider;
import org.springframework.security.oauth2.client.registration.ClientRegistration;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.client.registration.InMemoryClientRegistrationRepository;

@Configuration
public class GoogleOAuthConfiguration {
    // 인증정보가 둘 다 있을 때만 공식 Google OIDC 클라이언트를 등록한다.
    @Bean
    @Conditional(GoogleCredentialsPresent.class)
    ClientRegistrationRepository googleClientRegistrationRepository(
            org.springframework.core.env.Environment environment) {
        ClientRegistration google = CommonOAuth2Provider.GOOGLE.getBuilder("google")
                .clientId(environment.getRequiredProperty("GOOGLE_CLIENT_ID"))
                .clientSecret(environment.getRequiredProperty("GOOGLE_CLIENT_SECRET"))
                .scope("openid", "profile", "email")
                .build();
        return new InMemoryClientRegistrationRepository(google);
    }

    static final class GoogleCredentialsPresent implements Condition {
        @Override
        public boolean matches(ConditionContext context, AnnotatedTypeMetadata metadata) {
            String id = context.getEnvironment().getProperty("GOOGLE_CLIENT_ID");
            String secret = context.getEnvironment().getProperty("GOOGLE_CLIENT_SECRET");
            return id != null && !id.isBlank() && secret != null && !secret.isBlank();
        }
    }
}
