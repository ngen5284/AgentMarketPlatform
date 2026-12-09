package com.agentmarket.backend.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;

import java.time.Instant;

@Entity
@Table(name = "users",
        uniqueConstraints = {
                @UniqueConstraint(name = "uk_users_email", columnNames = "email"),
                @UniqueConstraint(name = "uk_users_google_id", columnNames = "google_id")
        },
        indexes = @Index(name = "idx_users_provider", columnList = "provider"))
public class User {
    public static final String SYSTEM_ADMIN_EMAIL = "system-admin@internal.invalid";
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    // 이메일은 앞뒤 공백을 제거하고 소문자로 저장한다.
    @Column(nullable = false, length = 320)
    private String email;

    // 비밀번호 원문은 받지 않는다. GOOGLE 계정에서는 null이다.
    @Column(name = "password_hash", length = 255)
    private String passwordHash;

    @Column(nullable = false, length = 80)
    private String nickname;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private AuthProvider provider;

    @Column(name = "google_id", length = 255)
    private String googleId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    private UserRole role = UserRole.USER;

    // 비밀번호 변경·재설정 후 기존 세션을 서버에서 거부하는 기준이다.
    @Column(name = "auth_version", nullable = false, columnDefinition = "BIGINT DEFAULT 0")
    private long authVersion;

    @Column(name = "created_at", nullable = false, updatable = false)
    private Instant createdAt;

    @Column(name = "updated_at", nullable = false)
    private Instant updatedAt;

    protected User() {
    }

    public static User local(String email, String passwordHash, String nickname) {
        User user = new User();
        user.email = regularEmail(email);
        user.passwordHash = requireHash(passwordHash);
        user.nickname = requireNickname(nickname);
        user.provider = AuthProvider.LOCAL;
        return user;
    }

    public static User google(String email, String googleId, String nickname) {
        User user = new User();
        user.email = regularEmail(email);
        user.googleId = requireGoogleId(googleId);
        user.nickname = requireNickname(nickname);
        user.provider = AuthProvider.GOOGLE;
        return user;
    }

    public static User systemAdmin() {
        User user = new User();
        user.email = SYSTEM_ADMIN_EMAIL;
        user.nickname = "SYSTEM_ADMIN";
        user.provider = AuthProvider.SYSTEM;
        user.role = UserRole.ADMIN;
        return user;
    }

    public void changeEmail(String email) {
        if (provider == AuthProvider.SYSTEM) {
            throw new IllegalStateException("시스템 계정은 변경할 수 없습니다.");
        }
        this.email = regularEmail(email);
    }

    public void changeNickname(String nickname) {
        if (provider == AuthProvider.SYSTEM) {
            throw new IllegalStateException("시스템 계정은 변경할 수 없습니다.");
        }
        this.nickname = requireNickname(nickname);
    }

    public void changePasswordHash(String passwordHash) {
        if (provider != AuthProvider.LOCAL) {
            throw new IllegalStateException("GOOGLE 계정에는 비밀번호를 저장할 수 없습니다.");
        }
        this.passwordHash = requireHash(passwordHash);
        this.authVersion++;
    }

    public void changeRole(UserRole role) {
        if (provider == AuthProvider.SYSTEM) {
            throw new IllegalStateException("시스템 계정은 변경할 수 없습니다.");
        }
        if (role == null) {
            throw new IllegalArgumentException("권한은 필수입니다.");
        }
        this.role = role;
    }

    @PrePersist
    protected void onCreate() {
        validateAccount();
        Instant now = Instant.now();
        createdAt = now;
        updatedAt = now;
    }

    @PreUpdate
    protected void onUpdate() {
        validateAccount();
        updatedAt = Instant.now();
    }

    private void validateAccount() {
        email = EmailAddressNormalizer.normalize(email);
        if (provider == null || role == null) {
            throw new IllegalStateException("제공자와 권한은 필수입니다.");
        }
        nickname = requireNickname(nickname);
        if (provider == AuthProvider.LOCAL) {
            if (SYSTEM_ADMIN_EMAIL.equals(email)) {
                throw new IllegalStateException("예약된 이메일입니다.");
            }
            // JPA 저장 직전에도 필수 해시 형식과 계정별 필드 조합을 확인한다.
            passwordHash = requireHash(passwordHash);
            if (googleId != null) {
                throw new IllegalStateException("LOCAL 계정에는 Google ID를 저장할 수 없습니다.");
            }
        } else if (provider == AuthProvider.GOOGLE) {
            if (SYSTEM_ADMIN_EMAIL.equals(email)) {
                throw new IllegalStateException("예약된 이메일입니다.");
            }
            googleId = requireGoogleId(googleId);
            if (passwordHash != null) {
                throw new IllegalStateException("GOOGLE 계정에는 비밀번호를 저장할 수 없습니다.");
            }
        } else if (provider == AuthProvider.SYSTEM) {
            if (!SYSTEM_ADMIN_EMAIL.equals(email) || !"SYSTEM_ADMIN".equals(nickname)
                    || role != UserRole.ADMIN || googleId != null || passwordHash != null) {
                throw new IllegalStateException("시스템 계정 정보가 올바르지 않습니다.");
            }
        } else {
            throw new IllegalStateException("지원하지 않는 계정 제공자입니다.");
        }
    }

    private static String regularEmail(String email) {
        String normalized = EmailAddressNormalizer.normalize(email);
        if (SYSTEM_ADMIN_EMAIL.equals(normalized)) {
            throw new IllegalArgumentException("예약된 이메일입니다.");
        }
        return normalized;
    }

    private static String requireHash(String hash) {
        // BCrypt 형식만 받아 원문을 password_hash에 실수로 저장하지 않도록 한다.
        if (hash == null || !hash.matches("\\$2[aby]\\$\\d{2}\\$[./A-Za-z0-9]{53}")) {
            throw new IllegalArgumentException("BCrypt 비밀번호 해시가 필요합니다.");
        }
        return hash;
    }

    private static String requireGoogleId(String googleId) {
        if (googleId == null || googleId.isBlank() || googleId.length() > 255) {
            throw new IllegalArgumentException("Google ID가 올바르지 않습니다.");
        }
        return googleId;
    }

    private static String requireNickname(String nickname) {
        if (nickname == null || nickname.isBlank() || nickname.length() > 80) {
            throw new IllegalArgumentException("닉네임이 올바르지 않습니다.");
        }
        return nickname.trim();
    }

    public Long getId() { return id; }
    public String getEmail() { return email; }
    public String getPasswordHash() { return passwordHash; }
    public String getNickname() { return nickname; }
    public AuthProvider getProvider() { return provider; }
    public String getGoogleId() { return googleId; }
    public UserRole getRole() { return role; }
    public long getAuthVersion() { return authVersion; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getUpdatedAt() { return updatedAt; }
}
