package com.agentmarket.backend.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

import java.time.Instant;
import java.time.LocalDate;

// 목적 전체에 걸친 이메일별 발송 예약과 결과를 직렬화한다.
@Entity
@Table(name = "email_dispatch_states")
public class EmailDispatchState {
    @Id
    @Column(length = 320)
    private String email;

    @Column(name = "last_attempt_at")
    private Instant lastAttemptAt;

    @Column(name = "pending_token", length = 36)
    private String pendingToken;

    @Column(name = "pending_since")
    private Instant pendingSince;

    @Column(name = "pending_date")
    private LocalDate pendingDate;

    @Column(name = "old_code_invalidated", nullable = false)
    private boolean oldCodeInvalidated;

    @Column(name = "last_outcome", nullable = false, length = 20)
    private String lastOutcome = "NONE";

    protected EmailDispatchState() {
    }

    public EmailDispatchState(String email) {
        this.email = EmailAddressNormalizer.normalize(email);
    }

    public void reserve(String token, Instant since, LocalDate date, boolean invalidatedOldCode) {
        pendingToken = token;
        pendingSince = since;
        pendingDate = date;
        oldCodeInvalidated = invalidatedOldCode;
        lastOutcome = "PENDING";
    }

    public void finish(String outcome, Instant attemptedAt) {
        lastAttemptAt = attemptedAt;
        lastOutcome = outcome;
        clearPending();
    }

    public void failDefinite() {
        lastOutcome = "FAILED";
        clearPending();
    }

    public void clearPending() {
        pendingToken = null;
        pendingSince = null;
        pendingDate = null;
        oldCodeInvalidated = false;
    }

    public String getEmail() { return email; }
    public Instant getLastAttemptAt() { return lastAttemptAt; }
    public String getPendingToken() { return pendingToken; }
    public Instant getPendingSince() { return pendingSince; }
    public LocalDate getPendingDate() { return pendingDate; }
    public boolean isOldCodeInvalidated() { return oldCodeInvalidated; }
    public String getLastOutcome() { return lastOutcome; }
}
