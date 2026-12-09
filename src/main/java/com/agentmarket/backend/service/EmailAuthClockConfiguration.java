package com.agentmarket.backend.service;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

import java.security.SecureRandom;
import java.time.Clock;

@Configuration
public class EmailAuthClockConfiguration {
    @Bean
    public Clock emailAuthClock() { return Clock.systemUTC(); }

    @Bean
    public SecureRandom emailCodeRandom() { return new SecureRandom(); }
}
