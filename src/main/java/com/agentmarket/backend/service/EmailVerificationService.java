package com.agentmarket.backend.service;

import com.agentmarket.backend.entity.EmailAddressNormalizer;
import com.agentmarket.backend.entity.EmailDispatchState;
import com.agentmarket.backend.entity.EmailVerification;
import com.agentmarket.backend.entity.EmailVerificationDailyLimit;
import com.agentmarket.backend.entity.EmailVerificationPurpose;
import com.agentmarket.backend.entity.AuthProvider;
import com.agentmarket.backend.exception.EmailAuthException;
import com.agentmarket.backend.repository.EmailDispatchStateRepository;
import com.agentmarket.backend.repository.EmailVerificationDailyLimitRepository;
import com.agentmarket.backend.repository.EmailVerificationRepository;
import com.agentmarket.backend.repository.UserRepository;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.UUID;
import java.util.regex.Pattern;

@Service
public class EmailVerificationService {
    private static final Logger log = LoggerFactory.getLogger(EmailVerificationService.class);
    private static final Pattern EMAIL_FORMAT = Pattern.compile("^[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}$", Pattern.CASE_INSENSITIVE);
    private static final Duration CODE_LIFETIME = Duration.ofMinutes(3);
    private static final Duration RESULT_LIFETIME = Duration.ofMinutes(15);
    private static final Duration RESEND_INTERVAL = Duration.ofSeconds(60);
    private static final Duration LOCK_DURATION = Duration.ofMinutes(15);
    private static final Duration PENDING_TIMEOUT = Duration.ofMinutes(2);
    private static final ZoneId KST = ZoneId.of("Asia/Seoul");

    private final EmailVerificationRepository verifications;
    private final UserRepository users;
    private final EmailVerificationDailyLimitRepository dailyLimits;
    private final EmailDispatchStateRepository dispatchStates;
    private final EmailSender sender;
    private final EmailCodeSecurity codes;
    private final Clock clock;
    private final TransactionTemplate transactions;

    public EmailVerificationService(EmailVerificationRepository verifications, UserRepository users,
                                    EmailVerificationDailyLimitRepository dailyLimits,
                                    EmailDispatchStateRepository dispatchStates,
                                    EmailSender sender, EmailCodeSecurity codes,
                                    Clock clock, PlatformTransactionManager transactionManager) {
        this.verifications = verifications;
        this.users = users;
        this.dailyLimits = dailyLimits;
        this.dispatchStates = dispatchStates;
        this.sender = sender;
        this.codes = codes;
        this.clock = clock;
        this.transactions = new TransactionTemplate(transactionManager);
    }

    public void sendCode(String email, EmailVerificationPurpose purpose) {
        String normalizedEmail = validatedEmail(email);
        requirePurpose(purpose);
        codes.ensureConfigured();
        sender.ensureConfigured();
        // 계정 존재 여부를 응답에서 드러내지 않으며, 없는 계정의 재설정 토큰은 만들지 않는다.
        if (purpose == EmailVerificationPurpose.RESET_PASSWORD && !isLocalAccount(normalizedEmail)) return;
        ensureDispatchRow(normalizedEmail);

        // 예약을 커밋한 뒤 SMTP를 호출한다. 메일 발송 중 DB 잠금을 유지하지 않는다.
        Reservation reservation = transactions.execute(status -> reserve(normalizedEmail, purpose));
        String code = codes.generateCode();
        String codeHash = codes.hash(normalizedEmail, purpose, code);
        try {
            sender.send(normalizedEmail, purpose, code);
        } catch (EmailDeliveryException exception) {
            finishFailureQuietly(normalizedEmail, purpose, reservation, exception.isUncertain());
            throw new EmailAuthException(HttpStatus.SERVICE_UNAVAILABLE, "이메일 발송을 완료하지 못했습니다.");
        } catch (RuntimeException exception) {
            finishFailureQuietly(normalizedEmail, purpose, reservation, true);
            throw new EmailAuthException(HttpStatus.SERVICE_UNAVAILABLE, "이메일 발송을 완료하지 못했습니다.");
        }

        try {
            transactions.executeWithoutResult(status -> confirmSent(normalizedEmail, purpose, reservation, codeHash));
        } catch (RuntimeException exception) {
            // SMTP 접수 후 DB 확정 실패는 전달 여부가 불확실하므로 횟수를 복구하지 않는다.
            finishFailureQuietly(normalizedEmail, purpose, reservation, true);
            throw new EmailAuthException(HttpStatus.SERVICE_UNAVAILABLE, "이메일 발송 결과를 확인할 수 없습니다.");
        }
    }

    public void sendResetCodePublic(String email) {
        try {
            sendCode(email, EmailVerificationPurpose.RESET_PASSWORD);
        } catch (EmailAuthException exception) {
            // 재발송 제한·진행 상태가 계정 존재 여부를 드러내지 않도록 동일한 202를 반환한다.
            if (exception.getStatus() != HttpStatus.TOO_MANY_REQUESTS
                    && exception.getStatus() != HttpStatus.CONFLICT) throw exception;
        }
    }

    public String verifyCode(String email, EmailVerificationPurpose purpose, String code) {
        String normalizedEmail = validatedEmail(email);
        requirePurpose(purpose);
        if (code == null || !code.matches("[0-9]{6}")) {
            throw new EmailAuthException(HttpStatus.BAD_REQUEST, "인증코드는 숫자 6자리여야 합니다.");
        }
        codes.ensureConfigured();

        // 실패 횟수도 커밋되어야 하므로 결과를 반환받은 뒤 오류 응답을 발생시킨다.
        Decision decision = transactions.execute(status -> verifyLocked(normalizedEmail, purpose, code));
        if (decision != null) {
            if (decision.token() != null) {
                return decision.token();
            }
            throw new EmailAuthException(decision.status(), decision.message(), decision.retryAfter());
        }
        throw new IllegalStateException("인증 결과를 확인할 수 없습니다.");
    }

    private void ensureDispatchRow(String email) {
        if (dispatchStates.existsById(email)) {
            return;
        }
        try {
            transactions.executeWithoutResult(status -> dispatchStates.saveAndFlush(new EmailDispatchState(email)));
        } catch (DataIntegrityViolationException exception) {
            // 다른 요청이 동일 이메일의 첫 잠금 행을 먼저 만들었다.
        }
    }

    private Reservation reserve(String email, EmailVerificationPurpose purpose) {
        Instant now = clock.instant();
        EmailDispatchState state = dispatchStates.findForUpdate(email).orElseThrow();
        if (state.getPendingToken() != null) {
            Instant expires = state.getPendingSince().plus(PENDING_TIMEOUT);
            if (now.isBefore(expires)) {
                throw limited("이메일 발송이 처리 중입니다.", Duration.between(now, expires).toSeconds());
            }
            // 중단된 발송은 전달 여부가 불확실하다. 예약 횟수는 유지한다.
            state.finish("UNCERTAIN", state.getPendingSince());
        }
        if (state.getLastAttemptAt() != null) {
            Instant next = state.getLastAttemptAt().plus(RESEND_INTERVAL);
            if (now.isBefore(next)) {
                throw limited("인증코드는 60초 후 다시 요청할 수 있습니다.", Duration.between(now, next).toSeconds());
            }
        }

        EmailVerification verification = verifications.findForUpdate(email, purpose).orElse(null);
        if (verification != null) {
            if (verification.getVerifiedAt() != null) {
                boolean reusableReset = purpose == EmailVerificationPurpose.RESET_PASSWORD
                        && (verification.getResultConsumedAt() != null
                        || verification.getResultExpiresAt() != null
                        && !now.isBefore(verification.getResultExpiresAt()));
                if (!reusableReset) throw new EmailAuthException(HttpStatus.CONFLICT, "이미 완료된 인증입니다.");
            }
            if (verification.getLockedUntil() != null && now.isBefore(verification.getLockedUntil())) {
                throw limited("인증이 잠겨 있습니다.", Duration.between(now, verification.getLockedUntil()).toSeconds());
            }
        }

        LocalDate date = EmailVerificationDailyLimit.dateInKst(now);
        EmailVerificationDailyLimit daily = dailyLimits.findForUpdate(email, date).orElse(null);
        if (daily == null) {
            daily = dailyLimits.saveAndFlush(new EmailVerificationDailyLimit(email, date, 0));
        }
        if (daily.getSendCount() >= 3) {
            Instant nextDay = date.plusDays(1).atStartOfDay(KST).toInstant();
            throw limited("오늘의 인증코드 발송 횟수를 초과했습니다.", Duration.between(now, nextDay).toSeconds());
        }

        boolean invalidatedOldCode = verification != null && verification.getUsedAt() == null;
        if (invalidatedOldCode) {
            verification.setUsedAt(now);
        }
        daily.setSendCount(daily.getSendCount() + 1);
        String token = UUID.randomUUID().toString();
        state.reserve(token, now, date, invalidatedOldCode);
        return new Reservation(token, now, date);
    }

    private void confirmSent(String email, EmailVerificationPurpose purpose,
                             Reservation reservation, String codeHash) {
        EmailDispatchState state = dispatchStates.findForUpdate(email).orElseThrow();
        if (!reservation.token().equals(state.getPendingToken())) {
            throw new IllegalStateException("발송 예약 상태가 변경되었습니다.");
        }
        if (purpose == EmailVerificationPurpose.RESET_PASSWORD && !isLocalAccount(email)) {
            // 발송 도중 탈퇴했다면 코드를 활성화하지 않는다.
            state.finish("UNCERTAIN", reservation.since());
            return;
        }
        EmailVerification verification = verifications.findForUpdate(email, purpose).orElse(null);
        if (verification == null) {
            verification = new EmailVerification(email, purpose, codeHash,
                    reservation.since(), reservation.since().plus(CODE_LIFETIME));
            verifications.save(verification);
        } else {
            verification.setCodeHash(codeHash);
            verification.setIssuedAt(reservation.since());
            verification.setExpiresAt(reservation.since().plus(CODE_LIFETIME));
            verification.setLastSentAt(reservation.since());
            verification.setVerifiedAt(null);
            verification.setUsedAt(null);
            verification.invalidateResult();
            if (verification.getLockedUntil() != null
                    && !reservation.since().isBefore(verification.getLockedUntil())) {
                verification.setFailedAttempts(0);
                verification.setLockedUntil(null);
            }
        }
        state.finish("SENT", reservation.since());
    }

    private void finishFailureQuietly(String email, EmailVerificationPurpose purpose,
                                      Reservation reservation, boolean uncertain) {
        try {
            transactions.executeWithoutResult(status -> finishFailure(email, purpose, reservation, uncertain));
        } catch (RuntimeException ignored) {
            // 예약은 남겨 두고 다음 요청에서 타임아웃 후 불확실 상태로 회수한다.
            log.warn("이메일 발송 예약 정리에 실패했습니다. 만료 후 불확실 상태로 회수됩니다.");
        }
    }

    private void finishFailure(String email, EmailVerificationPurpose purpose,
                               Reservation reservation, boolean uncertain) {
        EmailDispatchState state = dispatchStates.findForUpdate(email).orElseThrow();
        if (!reservation.token().equals(state.getPendingToken())) {
            return;
        }
        if (uncertain) {
            state.finish("UNCERTAIN", reservation.since());
            return;
        }
        EmailVerificationDailyLimit daily = dailyLimits.findForUpdate(email, reservation.date()).orElseThrow();
        daily.setSendCount(daily.getSendCount() - 1);
        if (state.isOldCodeInvalidated()) {
            verifications.findForUpdate(email, purpose).ifPresent(verification -> verification.setUsedAt(null));
        }
        state.failDefinite();
    }

    private Decision verifyLocked(String email, EmailVerificationPurpose purpose, String code) {
        Instant now = clock.instant();
        EmailVerification verification = verifications.findForUpdate(email, purpose).orElse(null);
        if (verification == null) {
            return new Decision(HttpStatus.BAD_REQUEST, "인증코드를 확인할 수 없습니다.", null);
        }
        if (verification.getLockedUntil() != null && now.isBefore(verification.getLockedUntil())) {
            return new Decision(HttpStatus.TOO_MANY_REQUESTS, "인증이 잠겨 있습니다.",
                    retrySeconds(Duration.between(now, verification.getLockedUntil()).toSeconds()));
        }
        if (verification.getUsedAt() != null || verification.getVerifiedAt() != null) {
            return new Decision(HttpStatus.CONFLICT, "사용할 수 없는 인증코드입니다.", null);
        }
        if (!now.isBefore(verification.getExpiresAt())) {
            verification.setUsedAt(now);
            return new Decision(HttpStatus.GONE, "인증코드가 만료되었습니다.", null);
        }
        if (!codes.matches(email, purpose, code, verification.getCodeHash())) {
            int failures = verification.getFailedAttempts() + 1;
            verification.setFailedAttempts(failures);
            if (failures >= 3) {
                verification.setLockedUntil(now.plus(LOCK_DURATION));
                verification.setUsedAt(now);
                return new Decision(HttpStatus.TOO_MANY_REQUESTS, "인증이 잠겨 있습니다.", LOCK_DURATION.toSeconds());
            }
            return new Decision(HttpStatus.BAD_REQUEST, "인증코드가 올바르지 않습니다.", null);
        }
        String token = codes.generateResultToken();
        // 코드는 즉시 소진하고 완료 토큰만 짧은 시간 동안 회원가입에 사용할 수 있다.
        verification.issueResultToken(codes.hashResultToken(token), now.plus(RESULT_LIFETIME));
        verification.setVerifiedAt(now);
        verification.setUsedAt(now);
        return new Decision(HttpStatus.OK, null, null, token);
    }

    private String validatedEmail(String email) {
        String normalized;
        try {
            normalized = EmailAddressNormalizer.normalize(email);
        } catch (IllegalArgumentException exception) {
            throw new EmailAuthException(HttpStatus.BAD_REQUEST, "이메일 형식이 올바르지 않습니다.");
        }
        if (!EMAIL_FORMAT.matcher(normalized).matches()) {
            throw new EmailAuthException(HttpStatus.BAD_REQUEST, "이메일 형식이 올바르지 않습니다.");
        }
        return normalized;
    }

    private void requirePurpose(EmailVerificationPurpose purpose) {
        if (purpose == null) {
            throw new EmailAuthException(HttpStatus.BAD_REQUEST, "인증 목적은 필수입니다.");
        }
    }

    private boolean isLocalAccount(String email) {
        return users.findStoredByEmail(email)
                .map(user -> user.getProvider() == AuthProvider.LOCAL).orElse(false);
    }

    private EmailAuthException limited(String message, long seconds) {
        return new EmailAuthException(HttpStatus.TOO_MANY_REQUESTS, message, retrySeconds(seconds));
    }

    private long retrySeconds(long seconds) { return Math.max(1, seconds); }

    private record Reservation(String token, Instant since, LocalDate date) {}
    private record Decision(HttpStatus status, String message, Long retryAfter, String token) {
        private Decision(HttpStatus status, String message, Long retryAfter) {
            this(status, message, retryAfter, null);
        }
    }
}
