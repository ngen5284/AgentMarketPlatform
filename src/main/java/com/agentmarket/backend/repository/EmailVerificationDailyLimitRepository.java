package com.agentmarket.backend.repository;

import com.agentmarket.backend.entity.EmailAddressNormalizer;
import com.agentmarket.backend.entity.EmailVerificationDailyLimit;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.repository.query.Param;

import java.time.LocalDate;
import java.time.Instant;
import java.util.Optional;

public interface EmailVerificationDailyLimitRepository extends JpaRepository<EmailVerificationDailyLimit, Long> {
    @Modifying(flushAutomatically = true)
    @Query("delete from EmailVerificationDailyLimit daily where daily.email = :email and daily.sendDate < :today")
    int deletePastForEmail(@Param("email") String email, @Param("today") LocalDate today);
    default Optional<EmailVerificationDailyLimit> findByEmailAndSendDate(String email, LocalDate date) {
        return findStoredByEmailAndSendDate(EmailAddressNormalizer.normalize(email), date);
    }

    default Optional<EmailVerificationDailyLimit> findByEmailAt(String email, Instant sentAt) {
        return findByEmailAndSendDate(email, EmailVerificationDailyLimit.dateInKst(sentAt));
    }

    @Query("select daily from EmailVerificationDailyLimit daily where daily.email = :email and daily.sendDate = :date")
    Optional<EmailVerificationDailyLimit> findStoredByEmailAndSendDate(@Param("email") String email,
                                                                       @Param("date") LocalDate date);

    // 신규 집계 행은 UNIQUE 키로, 기존 행은 잠금으로 동시 갱신을 보호할 수 있다.
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select daily from EmailVerificationDailyLimit daily where daily.email = :email and daily.sendDate = :date")
    Optional<EmailVerificationDailyLimit> findForUpdate(@Param("email") String normalizedEmail,
                                                        @Param("date") LocalDate date);
}
