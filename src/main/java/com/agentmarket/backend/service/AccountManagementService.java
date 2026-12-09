package com.agentmarket.backend.service;

import com.agentmarket.backend.dto.AccountDeletionRequest;
import com.agentmarket.backend.dto.PasswordChangeRequest;
import com.agentmarket.backend.dto.PasswordResetConfirmRequest;
import com.agentmarket.backend.dto.UserResponse;
import com.agentmarket.backend.entity.AuthProvider;
import com.agentmarket.backend.entity.EmailAddressNormalizer;
import com.agentmarket.backend.entity.EmailVerificationPurpose;
import com.agentmarket.backend.entity.User;
import com.agentmarket.backend.entity.UserRole;
import com.agentmarket.backend.exception.AccountAuthException;
import com.agentmarket.backend.repository.AgentReportRepository;
import com.agentmarket.backend.repository.AgentRepository;
import com.agentmarket.backend.repository.EmailDispatchStateRepository;
import com.agentmarket.backend.repository.EmailVerificationRepository;
import com.agentmarket.backend.repository.EmailVerificationDailyLimitRepository;
import com.agentmarket.backend.entity.EmailVerificationDailyLimit;
import com.agentmarket.backend.repository.UserRepository;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.security.MessageDigest;
import java.time.Clock;
import java.util.HexFormat;
import java.util.List;

@Service
public class AccountManagementService {
    private final UserRepository users;
    private final AgentRepository agents;
    private final AgentReportRepository reports;
    private final EmailVerificationRepository verifications;
    private final EmailVerificationDailyLimitRepository dailyLimits;
    private final EmailDispatchStateRepository dispatchStates;
    private final EmailCodeSecurity tokens;
    private final PasswordEncoder passwords;
    private final Clock clock;

    public AccountManagementService(UserRepository users, AgentRepository agents, AgentReportRepository reports,
            EmailVerificationRepository verifications, EmailVerificationDailyLimitRepository dailyLimits,
            EmailDispatchStateRepository dispatchStates,
            EmailCodeSecurity tokens, PasswordEncoder passwords, Clock clock) {
        this.users = users;
        this.agents = agents;
        this.reports = reports;
        this.verifications = verifications;
        this.dailyLimits = dailyLimits;
        this.dispatchStates = dispatchStates;
        this.tokens = tokens;
        this.passwords = passwords;
        this.clock = clock;
    }

    @Transactional
    public UserResponse changeNickname(Long actorId, String nickname) {
        User actor = currentUserForUpdate(actorId);
        actor.changeNickname(nickname);
        return UserResponse.from(users.saveAndFlush(actor));
    }

    @Transactional
    public void changePassword(Long actorId, PasswordChangeRequest request) {
        User actor = currentUserForUpdate(actorId);
        requireLocal(actor);
        if (!passwords.matches(request.currentPassword(), actor.getPasswordHash())) {
            throw invalidPassword();
        }
        PasswordPolicy.validate(request.newPassword());
        if (passwords.matches(request.newPassword(), actor.getPasswordHash())) {
            throw new AccountAuthException(HttpStatus.BAD_REQUEST, "새 비밀번호는 기존 비밀번호와 달라야 합니다.");
        }
        // 비밀번호와 인증 버전을 같은 트랜잭션에서 변경해 다른 기기의 세션도 거부한다.
        actor.changePasswordHash(passwords.encode(request.newPassword()));
        users.saveAndFlush(actor);
    }

    @Transactional
    public void resetPassword(PasswordResetConfirmRequest request) {
        String email = normalizedEmail(request.email());
        PasswordPolicy.validate(request.newPassword());
        User actor = users.findStoredByEmailForUpdate(email).orElseThrow(this::invalidReset);
        if (actor.getProvider() != AuthProvider.LOCAL) throw invalidReset();
        var verification = verifications.findForUpdate(email, EmailVerificationPurpose.RESET_PASSWORD)
                .orElseThrow(this::invalidReset);
        if (verification.getVerifiedAt() == null || verification.getResultTokenHash() == null
                || verification.getResultConsumedAt() != null || verification.getResultExpiresAt() == null
                || !clock.instant().isBefore(verification.getResultExpiresAt())) throw invalidReset();
        byte[] actual = HexFormat.of().parseHex(tokens.hashResultToken(request.resetToken()));
        byte[] expected = HexFormat.of().parseHex(verification.getResultTokenHash());
        if (!MessageDigest.isEqual(actual, expected)) throw invalidReset();
        if (passwords.matches(request.newPassword(), actor.getPasswordHash())) {
            throw new AccountAuthException(HttpStatus.BAD_REQUEST, "새 비밀번호는 기존 비밀번호와 달라야 합니다.");
        }
        // 토큰 소비와 새 해시 저장은 한 DB 커밋으로 확정한다.
        actor.changePasswordHash(passwords.encode(request.newPassword()));
        verification.consumeResult(clock.instant());
        users.saveAndFlush(actor);
        verifications.flush();
    }

    @Transactional
    public void withdraw(Long actorId, AccountDeletionRequest request) {
        if (request == null || !"DELETE_MY_ACCOUNT".equals(request.confirmation())) {
            throw new AccountAuthException(HttpStatus.BAD_REQUEST, "탈퇴 확인값이 올바르지 않습니다.");
        }
        // 마지막 ADMIN 탈퇴 경쟁을 직렬화하기 위해 시스템 계정을 먼저 잠근다.
        User system = users.findByEmail(User.SYSTEM_ADMIN_EMAIL)
                .flatMap(user -> users.findByIdForUpdate(user.getId()))
                .orElseThrow(() -> new AccountAuthException(HttpStatus.SERVICE_UNAVAILABLE,
                        "시스템 계정을 확인할 수 없습니다."));
        User actor = currentUserForUpdate(actorId);
        if (actor.getRole() == UserRole.ADMIN
                && users.findLoginCapableAdminsForUpdate(UserRole.ADMIN,
                        List.of(AuthProvider.LOCAL, AuthProvider.GOOGLE)).size() <= 1) {
            throw new AccountAuthException(HttpStatus.CONFLICT, "마지막 관리자는 탈퇴할 수 없습니다.");
        }
        if (actor.getProvider() == AuthProvider.LOCAL) {
            if (request.password() == null || !passwords.matches(request.password(), actor.getPasswordHash())) {
                throw invalidPassword();
            }
        }
        // 한 트랜잭션에서 소유권, 신고 식별정보, 인증 상태와 계정을 함께 처리한다.
        agents.transferOwnedBy(actor.getId(), system);
        reports.anonymizeReporter(actor.getId());
        reports.anonymizeReviewer(actor.getId());
        dispatchStates.findForUpdate(actor.getEmail()).ifPresent(dispatchStates::delete);
        verifications.deleteAll(verifications.findByEmail(actor.getEmail()));
        verifications.flush();
        // 지난 날짜의 집계는 제거하고 오늘의 집계는 재가입을 통한 3회 제한 우회를 막기 위해 유지한다.
        dailyLimits.deletePastForEmail(actor.getEmail(), EmailVerificationDailyLimit.todayInKst(clock));
        users.delete(actor);
        users.flush();
    }

    private User currentUserForUpdate(Long actorId) {
        User actor = actorId == null ? null : users.findByIdForUpdate(actorId).orElse(null);
        if (actor == null) throw new AccountAuthException(HttpStatus.UNAUTHORIZED, "인증이 필요합니다.");
        if (actor.getProvider() != AuthProvider.LOCAL && actor.getProvider() != AuthProvider.GOOGLE) {
            throw new AccountAuthException(HttpStatus.FORBIDDEN, "시스템 계정은 사용할 수 없습니다.");
        }
        return actor;
    }

    private void requireLocal(User actor) {
        if (actor.getProvider() != AuthProvider.LOCAL) {
            throw new AccountAuthException(HttpStatus.FORBIDDEN, "LOCAL 계정에서만 사용할 수 있습니다.");
        }
    }

    private String normalizedEmail(String email) {
        try { return EmailAddressNormalizer.normalize(email); }
        catch (IllegalArgumentException exception) { throw invalidReset(); }
    }

    private AccountAuthException invalidReset() {
        return new AccountAuthException(HttpStatus.BAD_REQUEST, "비밀번호 재설정 정보를 확인할 수 없습니다.");
    }

    private AccountAuthException invalidPassword() {
        return new AccountAuthException(HttpStatus.BAD_REQUEST, "현재 비밀번호가 올바르지 않습니다.");
    }
}
