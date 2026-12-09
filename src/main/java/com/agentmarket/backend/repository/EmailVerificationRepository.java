package com.agentmarket.backend.repository;

import com.agentmarket.backend.entity.EmailAddressNormalizer;
import com.agentmarket.backend.entity.EmailVerification;
import com.agentmarket.backend.entity.EmailVerificationPurpose;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.List;
import java.util.Optional;

public interface EmailVerificationRepository extends JpaRepository<EmailVerification, Long> {
    default List<EmailVerification> findByEmail(String email) {
        return findStoredByEmail(EmailAddressNormalizer.normalize(email));
    }

    default Optional<EmailVerification> findByEmailAndPurpose(String email, EmailVerificationPurpose purpose) {
        return findStoredByEmailAndPurpose(EmailAddressNormalizer.normalize(email), purpose);
    }

    @Query("select verification from EmailVerification verification where verification.email = :email")
    List<EmailVerification> findStoredByEmail(@Param("email") String email);

    @Query("select verification from EmailVerification verification where verification.email = :email and verification.purpose = :purpose")
    Optional<EmailVerification> findStoredByEmailAndPurpose(@Param("email") String email,
                                                            @Param("purpose") EmailVerificationPurpose purpose);

    // 다음 단계의 발송·검증 서비스가 한 목적의 상태를 잠그고 갱신할 수 있다.
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select verification from EmailVerification verification where verification.email = :email and verification.purpose = :purpose")
    Optional<EmailVerification> findForUpdate(@Param("email") String normalizedEmail,
                                              @Param("purpose") EmailVerificationPurpose purpose);
}
