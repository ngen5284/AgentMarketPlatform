package com.agentmarket.backend.service;

import com.agentmarket.backend.entity.EmailVerificationPurpose;
import com.agentmarket.backend.exception.EmailAuthException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.HexFormat;
import java.util.Base64;

@Service
public class EmailCodeSecurity {
    private final byte[] secret;
    private final SecureRandom random;

    public EmailCodeSecurity(@Value("${EMAIL_HMAC_SECRET:}") String secret, SecureRandom random) {
        this.secret = secret.getBytes(StandardCharsets.UTF_8);
        this.random = random;
    }

    public void ensureConfigured() {
        if (secret.length < 32) {
            throw new EmailAuthException(HttpStatus.SERVICE_UNAVAILABLE, "이메일 인증 설정을 확인할 수 없습니다.");
        }
    }

    public String generateCode() {
        return String.format(java.util.Locale.ROOT, "%06d", random.nextInt(1_000_000));
    }

    public String generateResultToken() {
        byte[] value = new byte[32];
        random.nextBytes(value);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(value);
    }

    public String hashResultToken(String token) {
        try {
            return HexFormat.of().formatHex(
                    MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8)));
        } catch (java.security.NoSuchAlgorithmException exception) {
            throw new IllegalStateException(exception);
        }
    }

    public String hash(String normalizedEmail, EmailVerificationPurpose purpose, String code) {
        ensureConfigured();
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret, "HmacSHA256"));
            byte[] value = (normalizedEmail + "\0" + purpose.name() + "\0" + code)
                    .getBytes(StandardCharsets.UTF_8);
            return HexFormat.of().formatHex(mac.doFinal(value));
        } catch (Exception exception) {
            throw new EmailAuthException(HttpStatus.SERVICE_UNAVAILABLE, "이메일 인증 설정을 확인할 수 없습니다.");
        }
    }

    public boolean matches(String normalizedEmail, EmailVerificationPurpose purpose,
                           String code, String storedHash) {
        byte[] expected;
        try {
            expected = HexFormat.of().parseHex(storedHash);
        } catch (IllegalArgumentException exception) {
            return false;
        }
        byte[] actual = HexFormat.of().parseHex(hash(normalizedEmail, purpose, code));
        return MessageDigest.isEqual(actual, expected);
    }
}
