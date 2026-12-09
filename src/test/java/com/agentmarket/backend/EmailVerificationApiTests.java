package com.agentmarket.backend;

import com.agentmarket.backend.entity.EmailDispatchState;
import com.agentmarket.backend.entity.EmailVerification;
import com.agentmarket.backend.entity.EmailVerificationPurpose;
import com.agentmarket.backend.exception.EmailAuthException;
import com.agentmarket.backend.repository.EmailDispatchStateRepository;
import com.agentmarket.backend.repository.EmailVerificationDailyLimitRepository;
import com.agentmarket.backend.repository.EmailVerificationRepository;
import com.agentmarket.backend.repository.UserRepository;
import com.agentmarket.backend.entity.User;
import org.springframework.security.crypto.password.PasswordEncoder;
import com.agentmarket.backend.service.EmailCodeSecurity;
import com.agentmarket.backend.service.EmailDeliveryException;
import com.agentmarket.backend.service.EmailSender;
import com.agentmarket.backend.service.EmailVerificationService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;

import java.security.SecureRandom;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@TestPropertySource(properties = "EMAIL_HMAC_SECRET=test-secret-for-hmac-at-least-thirty-two-bytes")
class EmailVerificationApiTests {
    private static final String EMAIL = "verify@example.com";
    private final AtomicReference<Instant> now = new AtomicReference<>();
    private final List<String> sentCodes = new CopyOnWriteArrayList<>();

    @Autowired private WebApplicationContext webContext;
    private MockMvc mvc;
    @Autowired private EmailVerificationService service;
    @Autowired private EmailCodeSecurity security;
    @Autowired private EmailVerificationRepository verifications;
    @Autowired private UserRepository users;
    @Autowired private PasswordEncoder passwords;
    @Autowired private EmailVerificationDailyLimitRepository dailyLimits;
    @Autowired private EmailDispatchStateRepository dispatchStates;
    @MockitoBean private EmailSender sender;
    @MockitoBean private Clock clock;

    @BeforeEach
    void resetState() {
        mvc = MockMvcBuilders.webAppContextSetup(webContext).apply(springSecurity())
                .defaultRequest(get("/").with(csrf())).build();
        verifications.deleteAll();
        dailyLimits.deleteAll();
        dispatchStates.deleteAll();
        users.findByEmail(EMAIL).orElseGet(() -> users.saveAndFlush(
                User.local(EMAIL, passwords.encode("test-password-123"), "verify")));
        reset(sender, clock);
        sentCodes.clear();
        now.set(Instant.parse("2026-12-03T00:00:00Z"));
        when(clock.instant()).thenAnswer(invocation -> now.get());
        doAnswer(invocation -> {
            sentCodes.add(invocation.getArgument(2));
            return null;
        }).when(sender).send(anyString(), any(), anyString());
    }

    @Test
    void sendsSixDigitCodeAndStoresScopedHmacOnly() throws Exception {
        send(EMAIL, "SIGNUP").andExpect(status().isAccepted())
                .andExpect(jsonPath("$.message").exists())
                .andExpect(jsonPath("$.code").doesNotExist());
        String code = sentCodes.getFirst();
        assertTrue(code.matches("[0-9]{6}"));
        EmailVerification row = verification(EMAIL, EmailVerificationPurpose.SIGNUP);
        assertEquals(security.hash(EMAIL, EmailVerificationPurpose.SIGNUP, code), row.getCodeHash());
        assertNotEquals(code, row.getCodeHash());
        assertNotEquals(security.hash(EMAIL, EmailVerificationPurpose.RESET_PASSWORD, code), row.getCodeHash());
        assertEquals(now.get().plusSeconds(180), row.getExpiresAt());
        assertEquals(1, dailyLimits.findByEmailAt(EMAIL, now.get()).orElseThrow().getSendCount());
    }

    @Test
    void generatesLeadingZeroCode() {
        SecureRandom random = mock(SecureRandom.class);
        when(random.nextInt(1_000_000)).thenReturn(123);
        EmailCodeSecurity generator = new EmailCodeSecurity("long-test-secret-at-least-thirty-two-bytes", random);
        assertEquals("000123", generator.generateCode());
    }

    @Test
    void verifiesWithinThreeMinutesAndRejectsReuseAndWrongPurpose() throws Exception {
        send(EMAIL, "SIGNUP").andExpect(status().isAccepted());
        String code = sentCodes.getFirst();
        now.set(now.get().plusSeconds(179));
        verify(EMAIL, "RESET_PASSWORD", code).andExpect(status().isBadRequest());
        verify(EMAIL, "SIGNUP", code).andExpect(status().isOk())
                .andExpect(jsonPath("$.verified").value(true));
        EmailVerification row = verification(EMAIL, EmailVerificationPurpose.SIGNUP);
        assertNotNull(row.getVerifiedAt());
        assertNotNull(row.getUsedAt());
        assertNull(row.getResultConsumedAt());
        verify(EMAIL, "SIGNUP", code).andExpect(status().isConflict());
        send(EMAIL, "SIGNUP").andExpect(status().isConflict());
    }

    @Test
    void expiresAtExactlyThreeMinutes() throws Exception {
        send(EMAIL, "SIGNUP").andExpect(status().isAccepted());
        now.set(now.get().plusSeconds(180));
        verify(EMAIL, "SIGNUP", sentCodes.getFirst()).andExpect(status().isGone());
        assertNotNull(verification(EMAIL, EmailVerificationPurpose.SIGNUP).getUsedAt());
    }

    @Test
    void enforcesSixtySecondsAndInvalidatesOldCodeOnResend() throws Exception {
        send(EMAIL, "SIGNUP").andExpect(status().isAccepted());
        String oldCode = sentCodes.getFirst();
        now.set(now.get().plusSeconds(59));
        send(EMAIL, "SIGNUP").andExpect(status().isTooManyRequests())
                .andExpect(header().exists("Retry-After"));
        now.set(now.get().plusSeconds(1));
        send(EMAIL, "SIGNUP").andExpect(status().isAccepted());
        assertEquals(2, sentCodes.size());
        assertEquals(now.get().plusSeconds(180), verification(EMAIL, EmailVerificationPurpose.SIGNUP).getExpiresAt());
        verify(EMAIL, "SIGNUP", oldCode).andExpect(status().isBadRequest());
        verify(EMAIL, "SIGNUP", sentCodes.get(1)).andExpect(status().isOk());
    }

    @Test
    void limitsThreeSendsAcrossPurposesAndResetsAtKstMidnight() throws Exception {
        now.set(Instant.parse("2026-12-03T14:56:00Z"));
        send(EMAIL, "SIGNUP").andExpect(status().isAccepted());
        now.set(now.get().plusSeconds(60));
        send(EMAIL, "RESET_PASSWORD").andExpect(status().isAccepted());
        now.set(now.get().plusSeconds(60));
        send(EMAIL, "SIGNUP").andExpect(status().isAccepted());
        now.set(now.get().plusSeconds(60));
        send(EMAIL, "RESET_PASSWORD").andExpect(status().isAccepted());
        assertEquals(3, sentCodes.size());
        assertEquals(3, dailyLimits.findByEmailAndSendDate(EMAIL, LocalDate.of(2026, 12, 3))
                .orElseThrow().getSendCount());
        now.set(Instant.parse("2026-12-03T15:00:00Z"));
        send(EMAIL, "RESET_PASSWORD").andExpect(status().isAccepted());
        assertEquals(1, dailyLimits.findByEmailAndSendDate(EMAIL, LocalDate.of(2026, 12, 4))
                .orElseThrow().getSendCount());
    }

    @Test
    void locksAfterThirdFailureAndRequiresNewCodeAfterFifteenMinutes() throws Exception {
        send(EMAIL, "SIGNUP").andExpect(status().isAccepted());
        String correct = sentCodes.getFirst();
        verify(EMAIL, "SIGNUP", wrongCode(correct)).andExpect(status().isBadRequest());
        assertEquals(1, verification(EMAIL, EmailVerificationPurpose.SIGNUP).getFailedAttempts());
        verify(EMAIL, "SIGNUP", wrongCode(correct)).andExpect(status().isBadRequest());
        assertEquals(2, verification(EMAIL, EmailVerificationPurpose.SIGNUP).getFailedAttempts());
        verify(EMAIL, "SIGNUP", wrongCode(correct)).andExpect(status().isTooManyRequests());
        assertEquals(3, verification(EMAIL, EmailVerificationPurpose.SIGNUP).getFailedAttempts());
        verify(EMAIL, "SIGNUP", correct).andExpect(status().isTooManyRequests());
        send(EMAIL, "SIGNUP").andExpect(status().isTooManyRequests());
        now.set(now.get().plusSeconds(900));
        verify(EMAIL, "SIGNUP", correct).andExpect(status().isConflict());
        send(EMAIL, "SIGNUP").andExpect(status().isAccepted());
        assertEquals(0, verification(EMAIL, EmailVerificationPurpose.SIGNUP).getFailedAttempts());
        assertNull(verification(EMAIL, EmailVerificationPurpose.SIGNUP).getLockedUntil());
        verify(EMAIL, "SIGNUP", sentCodes.getLast()).andExpect(status().isOk());
    }

    @Test
    void preservesFailureCountOnResend() throws Exception {
        send(EMAIL, "SIGNUP").andExpect(status().isAccepted());
        verify(EMAIL, "SIGNUP", wrongCode(sentCodes.getFirst())).andExpect(status().isBadRequest());
        now.set(now.get().plusSeconds(60));
        send(EMAIL, "SIGNUP").andExpect(status().isAccepted());
        assertEquals(1, verification(EMAIL, EmailVerificationPurpose.SIGNUP).getFailedAttempts());
    }

    @Test
    void definiteMailFailureReleasesReservationButUnknownOutcomeKeepsCount() throws Exception {
        reset(sender);
        doThrow(new EmailDeliveryException(false)).when(sender).send(anyString(), any(), anyString());
        send(EMAIL, "SIGNUP").andExpect(status().isServiceUnavailable());
        assertEquals(0, dailyLimits.findByEmailAt(EMAIL, now.get()).orElseThrow().getSendCount());
        assertTrue(verifications.findByEmail(EMAIL).isEmpty());
        assertNull(dispatchStates.findById(EMAIL).orElseThrow().getPendingToken());

        doThrow(new EmailDeliveryException(true)).when(sender).send(anyString(), any(), anyString());
        send(EMAIL, "SIGNUP").andExpect(status().isServiceUnavailable());
        assertEquals(1, dailyLimits.findByEmailAt(EMAIL, now.get()).orElseThrow().getSendCount());
        assertEquals("UNCERTAIN", dispatchStates.findById(EMAIL).orElseThrow().getLastOutcome());
        send(EMAIL, "SIGNUP").andExpect(status().isTooManyRequests());
    }

    @Test
    void uncertainResendInvalidatesOldCodeAndKeepsAttemptCount() throws Exception {
        send(EMAIL, "SIGNUP").andExpect(status().isAccepted());
        String oldCode = sentCodes.getFirst();
        now.set(now.get().plusSeconds(60));
        reset(sender);
        doThrow(new EmailDeliveryException(true)).when(sender).send(anyString(), any(), anyString());
        send(EMAIL, "SIGNUP").andExpect(status().isServiceUnavailable());
        verify(EMAIL, "SIGNUP", oldCode).andExpect(status().isConflict());
        assertEquals(2, dailyLimits.findByEmailAt(EMAIL, now.get()).orElseThrow().getSendCount());
    }

    @Test
    void definiteResendFailureRestoresOldCode() throws Exception {
        send(EMAIL, "SIGNUP").andExpect(status().isAccepted());
        String oldCode = sentCodes.getFirst();
        now.set(now.get().plusSeconds(60));
        reset(sender);
        doThrow(new EmailDeliveryException(false)).when(sender).send(anyString(), any(), anyString());
        send(EMAIL, "SIGNUP").andExpect(status().isServiceUnavailable());
        verify(EMAIL, "SIGNUP", oldCode).andExpect(status().isOk());
        assertEquals(1, dailyLimits.findByEmailAt(EMAIL, now.get()).orElseThrow().getSendCount());
    }

    @Test
    void rejectsInvalidRequestsWithoutExposingAccountExistence() throws Exception {
        mvc.perform(post("/api/auth/email/send-code").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"invalid\",\"purpose\":\"SIGNUP\"}"))
                .andExpect(status().isBadRequest());
        mvc.perform(post("/api/auth/email/send-code").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"a@example.com\",\"purpose\":\"UNKNOWN\"}"))
                .andExpect(status().isBadRequest());
        mvc.perform(post("/api/auth/email/verify-code").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"a@example.com\",\"purpose\":\"SIGNUP\",\"code\":\"123\"}"))
                .andExpect(status().isBadRequest());
        send("not-registered@example.com", "RESET_PASSWORD").andExpect(status().isAccepted());
    }

    @Test
    void concurrentSendsAndVerificationsAllowOnlyOneSuccess() throws Exception {
        int successes = parallel(3, () -> {
            try {
                service.sendCode("race@example.com", EmailVerificationPurpose.SIGNUP);
                return true;
            } catch (EmailAuthException exception) {
                return false;
            }
        });
        assertEquals(1, successes);
        assertEquals(1, dailyLimits.findByEmailAt("race@example.com", now.get()).orElseThrow().getSendCount());
        String code = sentCodes.getFirst();
        int verified = parallel(2, () -> {
            try {
                service.verifyCode("race@example.com", EmailVerificationPurpose.SIGNUP, code);
                return true;
            } catch (EmailAuthException exception) {
                return false;
            }
        });
        assertEquals(1, verified);
    }

    private int parallel(int count, java.util.concurrent.Callable<Boolean> operation) throws Exception {
        CountDownLatch ready = new CountDownLatch(count);
        CountDownLatch start = new CountDownLatch(1);
        try (var executor = Executors.newFixedThreadPool(count)) {
            var futures = new java.util.ArrayList<java.util.concurrent.Future<Boolean>>();
            for (int i = 0; i < count; i++) {
                futures.add(executor.submit(() -> {
                    ready.countDown();
                    start.await();
                    return operation.call();
                }));
            }
            assertTrue(ready.await(5, TimeUnit.SECONDS));
            start.countDown();
            int successes = 0;
            for (var future : futures) if (future.get(10, TimeUnit.SECONDS)) successes++;
            return successes;
        }
    }

    private org.springframework.test.web.servlet.ResultActions send(String email, String purpose) throws Exception {
        return mvc.perform(post("/api/auth/email/send-code").contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"" + email + "\",\"purpose\":\"" + purpose + "\"}"));
    }

    private org.springframework.test.web.servlet.ResultActions verify(String email, String purpose, String code) throws Exception {
        return mvc.perform(post("/api/auth/email/verify-code").contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"" + email + "\",\"purpose\":\"" + purpose + "\",\"code\":\"" + code + "\"}"));
    }

    private EmailVerification verification(String email, EmailVerificationPurpose purpose) {
        return verifications.findByEmailAndPurpose(email, purpose).orElseThrow();
    }

    private String wrongCode(String correct) { return correct.equals("999999") ? "000000" : "999999"; }
}
