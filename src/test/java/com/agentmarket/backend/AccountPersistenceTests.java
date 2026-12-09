package com.agentmarket.backend;

import com.agentmarket.backend.entity.AuthProvider;
import com.agentmarket.backend.entity.EmailVerification;
import com.agentmarket.backend.entity.EmailVerificationDailyLimit;
import com.agentmarket.backend.entity.EmailVerificationPurpose;
import com.agentmarket.backend.entity.User;
import com.agentmarket.backend.entity.UserRole;
import com.agentmarket.backend.repository.EmailVerificationDailyLimitRepository;
import com.agentmarket.backend.repository.EmailVerificationRepository;
import com.agentmarket.backend.repository.UserRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.test.context.ActiveProfiles;

import java.time.Instant;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;

@SpringBootTest
@ActiveProfiles("test")
class AccountPersistenceTests {
    private static final String BCRYPT_HASH = "$2a$10$" + "A".repeat(53);
    private static final String CODE_HASH = "a".repeat(64);

    @Autowired private UserRepository users;
    @Autowired private EmailVerificationRepository verifications;
    @Autowired private EmailVerificationDailyLimitRepository dailyLimits;

    @BeforeEach
    void clearAccountTables() {
        // 기존 Agent 테이블과 파일에는 접근하지 않는다.
        verifications.deleteAll();
        dailyLimits.deleteAll();
        users.deleteAll();
    }

    @Test
    void savesLocalUserWithCanonicalEmailAndDefaultRole() {
        User saved = users.saveAndFlush(User.local("  Alice@Example.COM  ", BCRYPT_HASH, "Alice"));
        assertNotNull(saved.getId());
        assertEquals("alice@example.com", saved.getEmail());
        assertEquals(AuthProvider.LOCAL, saved.getProvider());
        assertEquals(UserRole.USER, saved.getRole());
        assertEquals(BCRYPT_HASH, saved.getPasswordHash());
        assertNull(saved.getGoogleId());
        assertNotNull(saved.getCreatedAt());
        assertNotNull(saved.getUpdatedAt());
        assertEquals(saved.getId(), users.findByEmail(" ALICE@example.COM ").orElseThrow().getId());
        assertTrue(users.existsByEmail("ALICE@EXAMPLE.COM"));
        assertThrows(IllegalArgumentException.class, () -> User.local("a@example.com", "plain password", "A"));
    }

    @Test
    void preventsDuplicateEmailAcrossProviders() {
        users.saveAndFlush(User.local("duplicate@example.com", BCRYPT_HASH, "Local"));
        assertThrows(DataIntegrityViolationException.class,
                () -> users.saveAndFlush(User.google(" DUPLICATE@EXAMPLE.COM ", "google-other", "Google")));
        assertEquals(1, users.count());
    }

    @Test
    void savesGoogleUserWithoutPasswordAndPreventsDuplicateGoogleId() {
        User google = users.saveAndFlush(User.google("google@example.com", "google-sub-1", "Google"));
        assertEquals(AuthProvider.GOOGLE, google.getProvider());
        assertNull(google.getPasswordHash());
        assertEquals(google.getId(), users.findByGoogleId("google-sub-1").orElseThrow().getId());
        assertThrows(DataIntegrityViolationException.class,
                () -> users.saveAndFlush(User.google("another@example.com", "google-sub-1", "Other")));
    }

    @Test
    void storesAdminRoleAsEnum() {
        User admin = User.local("admin@example.com", BCRYPT_HASH, "Admin");
        admin.changeRole(UserRole.ADMIN);
        Long id = users.saveAndFlush(admin).getId();
        assertEquals(UserRole.ADMIN, users.findById(id).orElseThrow().getRole());
    }

    @Test
    void storesVerificationExpiryFailuresLockAndConsumption() {
        Instant issued = Instant.parse("2026-12-03T00:00:00Z");
        EmailVerification verification = new EmailVerification(
                "  VERIFY@Example.COM ", EmailVerificationPurpose.SIGNUP,
                CODE_HASH, issued, issued.plusSeconds(180));
        verification.setFailedAttempts(2);
        verification.setLockedUntil(issued.plusSeconds(900));
        verification.setVerifiedAt(issued.plusSeconds(120));
        verification.setUsedAt(issued.plusSeconds(130));
        verifications.saveAndFlush(verification);

        EmailVerification saved = verifications.findByEmailAndPurpose(
                "verify@example.com", EmailVerificationPurpose.SIGNUP).orElseThrow();
        assertEquals("verify@example.com", saved.getEmail());
        assertEquals(CODE_HASH, saved.getCodeHash());
        assertEquals(issued, saved.getIssuedAt());
        assertEquals(issued.plusSeconds(180), saved.getExpiresAt());
        assertEquals(issued, saved.getLastSentAt());
        assertEquals(2, saved.getFailedAttempts());
        assertEquals(issued.plusSeconds(900), saved.getLockedUntil());
        assertEquals(issued.plusSeconds(120), saved.getVerifiedAt());
        assertEquals(issued.plusSeconds(130), saved.getUsedAt());
        assertEquals(1, verifications.findByEmail(" VERIFY@example.COM ").size());
        assertThrows(IllegalArgumentException.class,
                () -> new EmailVerification("a@example.com", EmailVerificationPurpose.SIGNUP,
                        "123456", issued, issued.plusSeconds(180)));
    }

    @Test
    void keepsPurposeStateSeparateAndFailedAttemptsAcrossCodeReplacement() {
        Instant issued = Instant.parse("2026-12-03T00:00:00Z");
        EmailVerification signup = new EmailVerification(
                "same@example.com", EmailVerificationPurpose.SIGNUP,
                CODE_HASH, issued, issued.plusSeconds(180));
        signup.setFailedAttempts(2);
        verifications.saveAndFlush(signup);
        verifications.saveAndFlush(new EmailVerification(
                "same@example.com", EmailVerificationPurpose.RESET_PASSWORD,
                "b".repeat(64), issued, issued.plusSeconds(180)));

        signup.setCodeHash("c".repeat(64));
        signup.setIssuedAt(issued.plusSeconds(60));
        signup.setLastSentAt(issued.plusSeconds(60));
        signup.setExpiresAt(issued.plusSeconds(240));
        verifications.saveAndFlush(signup);
        assertEquals(2, verifications.findByEmailAndPurpose(
                "same@example.com", EmailVerificationPurpose.SIGNUP).orElseThrow().getFailedAttempts());
        assertEquals(0, verifications.findByEmailAndPurpose(
                "same@example.com", EmailVerificationPurpose.RESET_PASSWORD).orElseThrow().getFailedAttempts());
        assertEquals(2, verifications.findByEmail("same@example.com").size());
        assertThrows(DataIntegrityViolationException.class,
                () -> verifications.saveAndFlush(new EmailVerification(
                        " SAME@example.com ", EmailVerificationPurpose.SIGNUP,
                        "d".repeat(64), issued, issued.plusSeconds(180))));
    }

    @Test
    void storesEmailWideDailyCountWithUniqueDateKey() {
        Instant sentAt = Instant.parse("2026-12-03T16:00:00Z"); // KST 12월 4일 01:00
        LocalDate date = LocalDate.of(2026, 12, 4);
        dailyLimits.saveAndFlush(EmailVerificationDailyLimit.forInstant(" DAILY@Example.COM ", sentAt, 2));
        EmailVerificationDailyLimit current = dailyLimits.findByEmailAndSendDate(
                "daily@example.com", date).orElseThrow();
        assertEquals(2, current.getSendCount());
        assertEquals(current.getId(), dailyLimits.findByEmailAt(" DAILY@example.COM ", sentAt).orElseThrow().getId());
        current.setSendCount(3);
        dailyLimits.saveAndFlush(current);
        assertEquals(3, dailyLimits.findByEmailAndSendDate(
                "DAILY@example.com", date).orElseThrow().getSendCount());
        assertThrows(DataIntegrityViolationException.class,
                () -> dailyLimits.saveAndFlush(new EmailVerificationDailyLimit(
                        "daily@example.com", date, 1)));
        dailyLimits.saveAndFlush(new EmailVerificationDailyLimit(
                "daily@example.com", date.plusDays(1), 1));
        assertEquals(2, dailyLimits.count());
    }

    @Test
    void usesKstDateAcrossUtcDifferenceAndMidnight() {
        Instant beforeMidnight = Instant.parse("2026-12-03T14:59:00Z");
        Instant atMidnight = Instant.parse("2026-12-03T15:00:00Z");
        assertEquals(LocalDate.of(2026, 12, 3), EmailVerificationDailyLimit.dateInKst(beforeMidnight));
        assertEquals(LocalDate.of(2026, 12, 4), EmailVerificationDailyLimit.dateInKst(atMidnight));
        assertEquals(LocalDate.of(2026, 12, 3), atMidnight.atZone(ZoneOffset.UTC).toLocalDate());

        Clock utcClock = Clock.fixed(atMidnight, ZoneOffset.UTC);
        Clock otherClock = Clock.fixed(atMidnight, ZoneId.of("America/Los_Angeles"));
        assertEquals(LocalDate.of(2026, 12, 4), EmailVerificationDailyLimit.todayInKst(utcClock));
        assertEquals(LocalDate.of(2026, 12, 4), EmailVerificationDailyLimit.todayInKst(otherClock));

        dailyLimits.saveAndFlush(EmailVerificationDailyLimit.forInstant("shared@example.com", beforeMidnight, 3));
        dailyLimits.saveAndFlush(EmailVerificationDailyLimit.forInstant("shared@example.com", atMidnight, 0));
        assertEquals(3, dailyLimits.findByEmailAt("shared@example.com", beforeMidnight).orElseThrow().getSendCount());
        assertEquals(0, dailyLimits.findByEmailAt("shared@example.com", atMidnight).orElseThrow().getSendCount());
    }

    @Test
    void signupAndPasswordResetShareEmailWideDailyCount() {
        String email = "shared-purpose@example.com";
        Instant sentAt = Instant.parse("2026-12-03T15:00:00Z");
        verifications.saveAndFlush(new EmailVerification(email, EmailVerificationPurpose.SIGNUP,
                CODE_HASH, sentAt, sentAt.plusSeconds(180)));
        verifications.saveAndFlush(new EmailVerification(email, EmailVerificationPurpose.RESET_PASSWORD,
                "b".repeat(64), sentAt, sentAt.plusSeconds(180)));
        dailyLimits.saveAndFlush(EmailVerificationDailyLimit.forInstant(email, sentAt, 2));
        assertEquals(2, verifications.findByEmail(email).size());
        assertEquals(1, dailyLimits.count());
        assertEquals(2, dailyLimits.findByEmailAt(email, sentAt).orElseThrow().getSendCount());
    }

    @Test
    void rejectsMissingLocalPasswordAndUnexpectedGoogleId() throws Exception {
        assertThrows(IllegalArgumentException.class,
                () -> User.local("local@example.com", null, "Local"));
        assertThrows(IllegalArgumentException.class,
                () -> User.local("local@example.com", "", "Local"));
        User invalid = User.local("local@example.com", BCRYPT_HASH, "Local");
        setField(invalid, "googleId", "unexpected-sub");
        assertThrows(RuntimeException.class, () -> users.saveAndFlush(invalid));
        assertEquals(0, users.count());
    }

    @Test
    void rejectsMissingGoogleIdAndUnexpectedPassword() throws Exception {
        assertThrows(IllegalArgumentException.class,
                () -> User.google("google@example.com", null, "Google"));
        assertThrows(IllegalArgumentException.class,
                () -> User.google("google@example.com", " ", "Google"));
        User invalid = User.google("google@example.com", "google-sub", "Google");
        setField(invalid, "passwordHash", BCRYPT_HASH);
        assertThrows(RuntimeException.class, () -> users.saveAndFlush(invalid));
        assertEquals(0, users.count());
    }

    @Test
    void rejectsMissingCommonFieldsAtCreationAndPersistence() throws Exception {
        assertThrows(IllegalArgumentException.class,
                () -> User.local(null, BCRYPT_HASH, "Local"));
        assertThrows(IllegalArgumentException.class,
                () -> User.local("  ", BCRYPT_HASH, "Local"));
        assertThrows(IllegalArgumentException.class,
                () -> User.google("google@example.com", "sub", null));
        assertThrows(IllegalArgumentException.class,
                () -> User.google("google@example.com", "sub", "  "));

        User missingProvider = User.local("provider@example.com", BCRYPT_HASH, "Local");
        setField(missingProvider, "provider", null);
        assertThrows(RuntimeException.class, () -> users.saveAndFlush(missingProvider));
        User missingRole = User.local("role@example.com", BCRYPT_HASH, "Local");
        setField(missingRole, "role", null);
        assertThrows(RuntimeException.class, () -> users.saveAndFlush(missingRole));
        User missingNickname = User.local("nick@example.com", BCRYPT_HASH, "Local");
        setField(missingNickname, "nickname", "  ");
        assertThrows(RuntimeException.class, () -> users.saveAndFlush(missingNickname));
        assertEquals(0, users.count());
    }

    private void setField(User user, String name, Object value) throws Exception {
        var field = User.class.getDeclaredField(name);
        field.setAccessible(true);
        field.set(user, value);
    }
}
