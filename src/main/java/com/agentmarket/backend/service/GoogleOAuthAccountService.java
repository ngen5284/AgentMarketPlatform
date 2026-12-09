package com.agentmarket.backend.service;

import com.agentmarket.backend.dto.UserResponse;
import com.agentmarket.backend.entity.AuthProvider;
import com.agentmarket.backend.entity.EmailAddressNormalizer;
import com.agentmarket.backend.entity.User;
import com.agentmarket.backend.repository.UserRepository;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.security.oauth2.core.oidc.OidcIdToken;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.regex.Pattern;

@Service
public class GoogleOAuthAccountService {
    private static final Pattern EMAIL_FORMAT = Pattern.compile(
            "^[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}$", Pattern.CASE_INSENSITIVE);
    private final UserRepository users;
    private final TransactionTemplate transactions;

    public GoogleOAuthAccountService(UserRepository users, PlatformTransactionManager transactionManager) {
        this.users = users;
        this.transactions = new TransactionTemplate(transactionManager);
    }

    public UserResponse resolve(OidcIdToken idToken) {
        // 이 메서드는 Spring Security가 서명·Issuer·Audience를 검증한 OIDC ID 토큰에만 호출한다.
        if (idToken == null) {
            throw new GoogleOAuthException(GoogleOAuthException.Code.INVALID_IDENTITY);
        }
        String sub = idToken.getSubject();
        if (sub == null || sub.isBlank() || sub.length() > 255
                || !sub.equals(sub.trim())) {
            throw new GoogleOAuthException(GoogleOAuthException.Code.INVALID_IDENTITY);
        }
        String email;
        try {
            email = EmailAddressNormalizer.normalize(idToken.getClaimAsString("email"));
        } catch (IllegalArgumentException exception) {
            throw new GoogleOAuthException(GoogleOAuthException.Code.INVALID_IDENTITY);
        }
        if (!EMAIL_FORMAT.matcher(email).matches()
                || !Boolean.TRUE.equals(idToken.getClaim("email_verified"))) {
            throw new GoogleOAuthException(GoogleOAuthException.Code.INVALID_IDENTITY);
        }
        if (User.SYSTEM_ADMIN_EMAIL.equals(email)) {
            throw new GoogleOAuthException(GoogleOAuthException.Code.ACCOUNT_CONFLICT);
        }
        String nickname = initialNickname(idToken.getClaimAsString("name"));
        try {
            return transactions.execute(status -> findOrCreate(sub, email, nickname));
        } catch (DataIntegrityViolationException exception) {
            // 동시 최초 로그인에서는 UNIQUE 충돌 뒤 새 트랜잭션에서 생성된 계정을 다시 확인한다.
            return transactions.execute(status -> findExisting(sub, email));
        }
    }

    private UserResponse findOrCreate(String sub, String email, String nickname) {
        User existing = users.findByGoogleId(sub).orElse(null);
        if (existing != null) {
            return verifiedExisting(existing, email);
        }
        if (users.existsStoredByEmail(email)) {
            // 동시 첫 로그인 중 방금 생성된 동일 sub 계정이면 정상 재로그인으로 처리한다.
            return findExisting(sub, email);
        }
        User created = users.saveAndFlush(User.google(email, sub, nickname));
        return UserResponse.from(created);
    }

    private UserResponse findExisting(String sub, String email) {
        User existing = users.findByGoogleId(sub).orElse(null);
        if (existing == null) {
            throw new GoogleOAuthException(GoogleOAuthException.Code.ACCOUNT_CONFLICT);
        }
        return verifiedExisting(existing, email);
    }

    private UserResponse verifiedExisting(User existing, String email) {
        if (existing.getProvider() != AuthProvider.GOOGLE) {
            throw new GoogleOAuthException(GoogleOAuthException.Code.ACCOUNT_CONFLICT);
        }
        // Google 이메일이 바뀌어도 기존 계정의 이메일이나 닉네임을 자동 변경하지 않는다.
        if (!existing.getEmail().equals(email)) {
            throw new GoogleOAuthException(GoogleOAuthException.Code.EMAIL_CHANGED);
        }
        return UserResponse.from(existing);
    }

    private String initialNickname(String name) {
        if (name == null || name.isBlank() || name.length() > 80
                || name.chars().anyMatch(Character::isISOControl)) {
            return "Google 사용자";
        }
        return name.trim();
    }
}
