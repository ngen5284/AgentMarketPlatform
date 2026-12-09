package com.agentmarket.backend.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;
import jakarta.persistence.Version;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;

@Entity
@Table(name = "email_verification_daily_limits",
        uniqueConstraints = @UniqueConstraint(name = "uk_email_daily_limit", columnNames = {"email", "send_date"}))
public class EmailVerificationDailyLimit {
    private static final ZoneId KST = ZoneId.of("Asia/Seoul");

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    // 목적에 관계없이 이메일별 KST 날짜의 발송 합계를 보관한다.
    @Column(nullable = false, length = 320)
    private String email;

    @Column(name = "send_date", nullable = false)
    private LocalDate sendDate;

    @Column(name = "send_count", nullable = false)
    private int sendCount;

    // 향후 동시 발송 요청의 갱신 충돌을 감지한다.
    @Version
    @Column(name = "lock_version", nullable = false)
    private long lockVersion;

    protected EmailVerificationDailyLimit() {
    }

    public EmailVerificationDailyLimit(String email, LocalDate sendDate, int sendCount) {
        this.email = EmailAddressNormalizer.normalize(email);
        if (sendDate == null || sendCount < 0) {
            throw new IllegalArgumentException("발송 집계 날짜와 횟수가 올바르지 않습니다.");
        }
        this.sendDate = sendDate;
        this.sendCount = sendCount;
    }

    // 서버 기본 시간대와 무관하게 실제 시점을 한국 날짜로 변환한다.
    public static LocalDate dateInKst(Instant instant) {
        if (instant == null) {
            throw new IllegalArgumentException("발송 시각은 필수입니다.");
        }
        return instant.atZone(KST).toLocalDate();
    }

    public static LocalDate todayInKst(Clock clock) {
        if (clock == null) {
            throw new IllegalArgumentException("시계는 필수입니다.");
        }
        return dateInKst(clock.instant());
    }

    public static EmailVerificationDailyLimit forInstant(String email, Instant sentAt, int sendCount) {
        return new EmailVerificationDailyLimit(email, dateInKst(sentAt), sendCount);
    }

    public void setSendCount(int sendCount) {
        if (sendCount < 0) {
            throw new IllegalArgumentException("발송 횟수는 음수가 될 수 없습니다.");
        }
        this.sendCount = sendCount;
    }

    public Long getId() { return id; }
    public String getEmail() { return email; }
    public LocalDate getSendDate() { return sendDate; }
    public int getSendCount() { return sendCount; }
    public long getLockVersion() { return lockVersion; }
}
