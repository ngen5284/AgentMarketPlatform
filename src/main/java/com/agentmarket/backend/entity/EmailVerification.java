package com.agentmarket.backend.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import jakarta.persistence.Version;

import java.time.Instant;

@Entity
@Table(name = "email_verifications",
        uniqueConstraints = @UniqueConstraint(name = "uk_email_verification_target", columnNames = {"email", "purpose"}),
        indexes = {
                @Index(name = "idx_email_verification_expires", columnList = "expires_at"),
                @Index(name = "idx_email_verification_locked", columnList = "locked_until")
        })
public class EmailVerification {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    // 같은 이메일이라도 인증 목적마다 별도 실패·잠금 상태를 유지한다.
    @Column(nullable = false, length = 320)
    private String email;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 30)
    private EmailVerificationPurpose purpose;

    // 서버 비밀키를 사용하는 HMAC-SHA256의 64자리 16진수 결과를 저장할 자리.
    @Column(name = "code_hash", nullable = false, length = 64)
    private String codeHash;

    @Column(name = "issued_at", nullable = false)
    private Instant issuedAt;

    @Column(name = "expires_at", nullable = false)
    private Instant expiresAt;

    @Column(name = "last_sent_at", nullable = false)
    private Instant lastSentAt;

    @Column(name = "failed_attempts", nullable = false)
    private int failedAttempts;

    @Column(name = "locked_until")
    private Instant lockedUntil;

    @Column(name = "verified_at")
    private Instant verifiedAt;

    @Column(name = "used_at")
    private Instant usedAt;

    // 향후 회원가입·재설정에서 인증 결과를 한 번만 소비하기 위한 별도 시각.
    @Column(name = "result_consumed_at")
    private Instant resultConsumedAt;

    // 충분한 난수로 만든 일회용 완료 토큰의 SHA-256 검증값만 저장한다.
    @Column(name = "result_token_hash", length = 64)
    private String resultTokenHash;

    @Column(name = "result_expires_at")
    private Instant resultExpiresAt;

    // 향후 재발송·실패 갱신의 동시 요청 충돌을 감지한다.
    @Version
    @Column(name = "lock_version", nullable = false)
    private long lockVersion;

    protected EmailVerification() {
    }

    public EmailVerification(String email, EmailVerificationPurpose purpose,
                             String codeHash, Instant issuedAt, Instant expiresAt) {
        this.email = EmailAddressNormalizer.normalize(email);
        if (purpose == null || issuedAt == null || expiresAt == null || !expiresAt.isAfter(issuedAt)) {
            throw new IllegalArgumentException("인증 목적과 유효기간이 올바르지 않습니다.");
        }
        this.purpose = purpose;
        this.codeHash = requireCodeHash(codeHash);
        this.issuedAt = issuedAt;
        this.expiresAt = expiresAt;
        this.lastSentAt = issuedAt;
    }

    public void setCodeHash(String codeHash) { this.codeHash = requireCodeHash(codeHash); }
    public void setIssuedAt(Instant issuedAt) { this.issuedAt = issuedAt; }
    public void setExpiresAt(Instant expiresAt) { this.expiresAt = expiresAt; }
    public void setLastSentAt(Instant lastSentAt) { this.lastSentAt = lastSentAt; }
    public void setFailedAttempts(int failedAttempts) {
        if (failedAttempts < 0) {
            throw new IllegalArgumentException("인증 실패 횟수는 음수가 될 수 없습니다.");
        }
        this.failedAttempts = failedAttempts;
    }
    public void setLockedUntil(Instant lockedUntil) { this.lockedUntil = lockedUntil; }
    public void setVerifiedAt(Instant verifiedAt) { this.verifiedAt = verifiedAt; }
    public void setUsedAt(Instant usedAt) { this.usedAt = usedAt; }
    public void setResultConsumedAt(Instant resultConsumedAt) { this.resultConsumedAt = resultConsumedAt; }
    public void issueResultToken(String hash, Instant expiresAt) {
        this.resultTokenHash = requireCodeHash(hash);
        this.resultExpiresAt = java.util.Objects.requireNonNull(expiresAt);
        this.resultConsumedAt = null;
    }
    public void consumeResult(Instant now) {
        this.resultConsumedAt = now;
    }

    public void invalidateResult() {
        this.resultTokenHash = null;
        this.resultExpiresAt = null;
        this.resultConsumedAt = null;
    }

    private static String requireCodeHash(String hash) {
        if (hash == null || !hash.matches("[0-9a-fA-F]{64}")) {
            throw new IllegalArgumentException("HMAC-SHA256 형식의 인증코드 검증값이 필요합니다.");
        }
        return hash.toLowerCase(java.util.Locale.ROOT);
    }

    public Long getId() { return id; }
    public String getEmail() { return email; }
    public EmailVerificationPurpose getPurpose() { return purpose; }
    public String getCodeHash() { return codeHash; }
    public Instant getIssuedAt() { return issuedAt; }
    public Instant getExpiresAt() { return expiresAt; }
    public Instant getLastSentAt() { return lastSentAt; }
    public int getFailedAttempts() { return failedAttempts; }
    public Instant getLockedUntil() { return lockedUntil; }
    public Instant getVerifiedAt() { return verifiedAt; }
    public Instant getUsedAt() { return usedAt; }
    public Instant getResultConsumedAt() { return resultConsumedAt; }
    public String getResultTokenHash() { return resultTokenHash; }
    public Instant getResultExpiresAt() { return resultExpiresAt; }
    public long getLockVersion() { return lockVersion; }
}
