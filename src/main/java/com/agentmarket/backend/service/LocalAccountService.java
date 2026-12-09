package com.agentmarket.backend.service;

import com.agentmarket.backend.dto.SignupRequest;
import com.agentmarket.backend.dto.UserResponse;
import com.agentmarket.backend.entity.AuthProvider;
import com.agentmarket.backend.entity.EmailAddressNormalizer;
import com.agentmarket.backend.entity.EmailVerification;
import com.agentmarket.backend.entity.EmailVerificationPurpose;
import com.agentmarket.backend.entity.User;
import com.agentmarket.backend.exception.AccountAuthException;
import com.agentmarket.backend.repository.EmailVerificationRepository;
import com.agentmarket.backend.repository.UserRepository;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.security.MessageDigest;
import java.time.Clock;
import java.time.Instant;
import java.util.HexFormat;

@Service
public class LocalAccountService {
    private final UserRepository users;
    private final EmailVerificationRepository verifications;
    private final EmailCodeSecurity tokens;
    private final PasswordEncoder passwords;
    private final Clock clock;
    private final TransactionTemplate transactions;

    public LocalAccountService(UserRepository users, EmailVerificationRepository verifications,
                               EmailCodeSecurity tokens, PasswordEncoder passwords, Clock clock,
                               PlatformTransactionManager transactionManager) {
        this.users = users;
        this.verifications = verifications;
        this.tokens = tokens;
        this.passwords = passwords;
        this.clock = clock;
        this.transactions = new TransactionTemplate(transactionManager);
    }

    public UserResponse signup(SignupRequest request) {
        String email;
        try {
            email = EmailAddressNormalizer.normalize(request.email());
        } catch (IllegalArgumentException exception) {
            throw new AccountAuthException(HttpStatus.BAD_REQUEST, "이메일 형식이 올바르지 않습니다.");
        }
        if (!email.matches("(?i)^[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}$")) {
            throw new AccountAuthException(HttpStatus.BAD_REQUEST, "이메일 형식이 올바르지 않습니다.");
        }
        if (User.SYSTEM_ADMIN_EMAIL.equals(email)) {
            throw new AccountAuthException(HttpStatus.CONFLICT, "이미 사용 중인 이메일입니다.");
        }
        if (request.password().getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 72) {
            throw new AccountAuthException(HttpStatus.BAD_REQUEST, "비밀번호는 UTF-8 기준 72바이트를 초과할 수 없습니다.");
        }
        try {
            return transactions.execute(status -> createAccount(request, email));
        } catch (DataIntegrityViolationException exception) {
            // UNIQUE 제약이 동시 가입의 최종 방어선이다.
            throw new AccountAuthException(HttpStatus.CONFLICT, "이미 사용 중인 이메일입니다.");
        }
    }

    private UserResponse createAccount(SignupRequest request, String email) {
        EmailVerification verification = verifications.findForUpdate(email, EmailVerificationPurpose.SIGNUP)
                .orElseThrow(() -> invalidToken());
        Instant now = clock.instant();
        if (verification.getVerifiedAt() == null || verification.getResultTokenHash() == null
                || verification.getResultConsumedAt() != null) {
            throw invalidToken();
        }
        if (verification.getResultExpiresAt() == null || !now.isBefore(verification.getResultExpiresAt())) {
            throw new AccountAuthException(HttpStatus.GONE, "이메일 인증 결과가 만료되었습니다.");
        }
        byte[] actual = HexFormat.of().parseHex(tokens.hashResultToken(request.verificationToken()));
        byte[] expected = HexFormat.of().parseHex(verification.getResultTokenHash());
        if (!MessageDigest.isEqual(actual, expected)) {
            throw invalidToken();
        }
        if (users.existsStoredByEmail(email)) {
            throw new AccountAuthException(HttpStatus.CONFLICT, "이미 사용 중인 이메일입니다.");
        }
        // 사용자 생성과 인증 결과 소비는 한 트랜잭션에서 함께 커밋된다.
        User user = users.saveAndFlush(User.local(email, passwords.encode(request.password()), request.nickname()));
        verification.consumeResult(now);
        return UserResponse.from(user);
    }

    public User login(String email, String password) {
        String normalized;
        try {
            normalized = EmailAddressNormalizer.normalize(email);
        } catch (IllegalArgumentException exception) {
            throw invalidCredentials();
        }
        User user = users.findStoredByEmail(normalized).orElseThrow(this::invalidCredentials);
        if (user.getProvider() != AuthProvider.LOCAL
                || !passwords.matches(password, user.getPasswordHash())) {
            throw invalidCredentials();
        }
        return user;
    }

    public UserResponse currentUser(Long id) {
        User user = users.findById(id)
                .orElseThrow(() -> new AccountAuthException(HttpStatus.UNAUTHORIZED, "인증이 필요합니다."));
        if (user.getProvider() != AuthProvider.LOCAL && user.getProvider() != AuthProvider.GOOGLE) {
            throw new AccountAuthException(HttpStatus.UNAUTHORIZED, "인증이 필요합니다.");
        }
        return UserResponse.from(user);
    }

    private AccountAuthException invalidToken() {
        return new AccountAuthException(HttpStatus.BAD_REQUEST, "유효한 이메일 인증 결과가 필요합니다.");
    }

    private AccountAuthException invalidCredentials() {
        return new AccountAuthException(HttpStatus.UNAUTHORIZED, "이메일 또는 비밀번호가 올바르지 않습니다.");
    }
}
