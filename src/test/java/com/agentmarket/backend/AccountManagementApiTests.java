package com.agentmarket.backend;

import com.agentmarket.backend.entity.*;
import com.agentmarket.backend.repository.*;
import com.agentmarket.backend.service.EmailSender;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.ObjectMapper;

import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@TestPropertySource(properties = "EMAIL_HMAC_SECRET=test-secret-for-hmac-at-least-thirty-two-bytes")
class AccountManagementApiTests {
    private static final String OLD = "current-password-123";
    private static final String NEXT = "next-password-4567";
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired UserRepository users;
    @Autowired AgentRepository agents;
    @Autowired AgentReportRepository reports;
    @Autowired EmailVerificationRepository verifications;
    @Autowired EmailVerificationDailyLimitRepository daily;
    @Autowired EmailDispatchStateRepository dispatch;
    @Autowired PasswordEncoder passwords;
    @Autowired JdbcTemplate jdbc;
    @MockitoBean EmailSender sender;
    @MockitoBean Clock clock;
    private final AtomicReference<Instant> now = new AtomicReference<>();
    private final List<String> codes = new CopyOnWriteArrayList<>();

    @BeforeEach
    void clear() {
        reports.deleteAll();
        agents.deleteAll();
        verifications.deleteAll();
        dispatch.deleteAll();
        daily.deleteAll();
        users.findAll().stream().filter(user -> user.getProvider() != AuthProvider.SYSTEM)
                .forEach(users::delete);
        users.flush();
        now.set(Instant.parse("2026-12-03T00:00:00Z"));
        codes.clear();
        reset(sender, clock);
        when(clock.instant()).thenAnswer(call -> now.get());
        doAnswer(call -> { codes.add(call.getArgument(2)); return null; })
                .when(sender).send(anyString(), any(), anyString());
    }

    @Test
    void nicknameChangesForLocalAndGoogleButOtherFieldsAndSessionRemain() throws Exception {
        User local = local("nickname@example.com");
        User other = local("other@example.com");
        MockHttpSession session = login(local.getEmail(), OLD);
        mvc.perform(patch("/api/users/me").session(session).with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"nickname\":\"  new name  \",\"role\":\"ADMIN\",\"id\":999}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.nickname").value("new name"))
                .andExpect(jsonPath("$.role").value("USER"));
        mvc.perform(get("/api/auth/me").session(session)).andExpect(status().isOk())
                .andExpect(jsonPath("$.nickname").value("new name"));
        assertEquals("other@example.com", users.findById(other.getId()).orElseThrow().getEmail());
        assertEquals("nickname@example.com", users.findById(local.getId()).orElseThrow().getEmail());
        mvc.perform(patch("/api/users/me").session(session).with(csrf())
                .contentType(MediaType.APPLICATION_JSON).content("{\"nickname\":\"   \"}"))
                .andExpect(status().isBadRequest());
        mvc.perform(patch("/api/users/me").session(session).with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("nickname", "x".repeat(81)))))
                .andExpect(status().isBadRequest());
        mvc.perform(patch("/api/users/me").with(csrf()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"nickname\":\"anon\"}")).andExpect(status().isUnauthorized());
        User google = users.saveAndFlush(User.google("nickname-google@example.com", "nickname-sub", "old"));
        mvc.perform(patch("/api/users/me").with(csrf()).with(authentication(auth(google)))
                .contentType(MediaType.APPLICATION_JSON).content("{\"nickname\":\"Google New\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.nickname").value("Google New"));
    }

    @Test
    void passwordChangeChecksOldPasswordAndRevokesAllSessions() throws Exception {
        User user = local("change@example.com");
        MockHttpSession first = login(user.getEmail(), OLD);
        MockHttpSession second = login(user.getEmail(), OLD);
        for (String candidate : List.of(OLD, "short", "한".repeat(30))) {
            mvc.perform(post("/api/users/me/password").session(first).with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(json.writeValueAsBytes(Map.of("currentPassword", OLD, "newPassword", candidate))))
                    .andExpect(status().isBadRequest());
        }
        mvc.perform(post("/api/users/me/password").session(first).with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("currentPassword", "wrong", "newPassword", NEXT))))
                .andExpect(status().isBadRequest());
        mvc.perform(post("/api/users/me/password").session(first).with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("currentPassword", OLD, "newPassword", NEXT))))
                .andExpect(status().isNoContent());
        assertEquals(1, users.findById(user.getId()).orElseThrow().getAuthVersion());
        assertTrue(passwords.matches(NEXT, users.findById(user.getId()).orElseThrow().getPasswordHash()));
        mvc.perform(get("/api/auth/me").session(second)).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/auth/login").with(csrf()).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", user.getEmail(), "password", OLD))))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/auth/me").session(login(user.getEmail(), NEXT))).andExpect(status().isOk());
    }

    @Test
    void googleAndAnonymousCannotUseLocalPasswordChange() throws Exception {
        User google = users.saveAndFlush(User.google("google@example.com", "google-sub", "Google"));
        String body = json.writeValueAsString(Map.of("currentPassword", OLD, "newPassword", NEXT));
        mvc.perform(post("/api/users/me/password").with(csrf()).with(authentication(auth(google)))
                .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isForbidden());
        mvc.perform(post("/api/users/me/password").with(csrf())
                .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isUnauthorized());
        assertNull(users.findById(google.getId()).orElseThrow().getPasswordHash());
    }

    @Test
    void resetHidesUnknownAndGoogleAccountsAndDoesNotCreateTokens() throws Exception {
        User google = users.saveAndFlush(User.google("google-reset@example.com", "reset-sub", "Google"));
        for (String email : List.of("unknown@example.com", google.getEmail())) {
            mvc.perform(post("/api/auth/password-reset/send-code").with(csrf())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(json.writeValueAsBytes(Map.of("email", email))))
                    .andExpect(status().isAccepted()).andExpect(jsonPath("$.message").exists());
            assertTrue(verifications.findByEmail(email).isEmpty());
        }
        assertTrue(codes.isEmpty());
    }

    @Test
    void resetRateLimitsRemainEnforcedBehindGenericAcceptedResponse() throws Exception {
        User user = local("limited-reset@example.com");
        String body = json.writeValueAsString(Map.of("email", user.getEmail()));
        String unknown = json.writeValueAsString(Map.of("email", "limited-unknown@example.com"));
        var first = mvc.perform(post("/api/auth/password-reset/send-code").with(csrf())
                .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isAccepted()).andReturn();
        var limited = mvc.perform(post("/api/auth/password-reset/send-code").with(csrf())
                .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isAccepted()).andReturn();
        var absent = mvc.perform(post("/api/auth/password-reset/send-code").with(csrf())
                .contentType(MediaType.APPLICATION_JSON).content(unknown))
                .andExpect(status().isAccepted()).andReturn();
        assertEquals(first.getResponse().getContentAsString(), limited.getResponse().getContentAsString());
        assertEquals(first.getResponse().getContentAsString(), absent.getResponse().getContentAsString());
        assertEquals(1, codes.size());
        assertEquals(1, daily.findByEmailAt(user.getEmail(), now.get()).orElseThrow().getSendCount());
    }

    @Test
    void resetTokenIsSingleUseScopedAndRevokesExistingSession() throws Exception {
        User user = local("reset@example.com");
        MockHttpSession oldSession = login(user.getEmail(), OLD);
        String token = resetToken(user.getEmail());
        var row = verifications.findByEmailAndPurpose(user.getEmail(), EmailVerificationPurpose.RESET_PASSWORD)
                .orElseThrow();
        assertNotEquals(token, row.getResultTokenHash());
        mvc.perform(post("/api/auth/password-reset/confirm").with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", "other@example.com", "resetToken", token,
                        "newPassword", NEXT)))).andExpect(status().isBadRequest());
        mvc.perform(post("/api/auth/password-reset/confirm").with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", user.getEmail(), "resetToken", token,
                        "newPassword", NEXT)))).andExpect(status().isNoContent());
        mvc.perform(post("/api/auth/password-reset/confirm").with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", user.getEmail(), "resetToken", token,
                        "newPassword", "another-password-123")))).andExpect(status().isBadRequest());
        mvc.perform(get("/api/auth/me").session(oldSession)).andExpect(status().isUnauthorized());
        assertTrue(passwords.matches(NEXT, users.findById(user.getId()).orElseThrow().getPasswordHash()));
        login(user.getEmail(), NEXT);
    }

    @Test
    void expiredResetTokenDoesNotChangePasswordOrConsumeToken() throws Exception {
        User user = local("expired@example.com");
        String token = resetToken(user.getEmail());
        now.set(now.get().plusSeconds(900));
        mvc.perform(post("/api/auth/password-reset/confirm").with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", user.getEmail(), "resetToken", token,
                        "newPassword", NEXT)))).andExpect(status().isBadRequest());
        assertTrue(passwords.matches(OLD, users.findById(user.getId()).orElseThrow().getPasswordHash()));
        assertNull(verifications.findByEmailAndPurpose(user.getEmail(), EmailVerificationPurpose.RESET_PASSWORD)
                .orElseThrow().getResultConsumedAt());
    }

    @Test
    void resetCodeExpiresAtThreeMinutesAndSignupTokenCannotResetPassword() throws Exception {
        User user = local("purpose@example.com");
        mvc.perform(post("/api/auth/email/send-code").with(csrf()).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", user.getEmail(), "purpose", "SIGNUP"))))
                .andExpect(status().isAccepted());
        var signup = mvc.perform(post("/api/auth/email/verify-code").with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", user.getEmail(), "purpose", "SIGNUP",
                        "code", codes.getLast())))).andExpect(status().isOk()).andReturn();
        String signupToken = json.readTree(signup.getResponse().getContentAsString())
                .get("verificationToken").asText();
        mvc.perform(post("/api/auth/password-reset/confirm").with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", user.getEmail(),
                        "resetToken", signupToken, "newPassword", NEXT))))
                .andExpect(status().isBadRequest());
        now.set(now.get().plusSeconds(60));
        mvc.perform(post("/api/auth/password-reset/send-code").with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", user.getEmail()))))
                .andExpect(status().isAccepted());
        String resetCode = codes.getLast();
        now.set(now.get().plusSeconds(180));
        mvc.perform(post("/api/auth/password-reset/verify-code").with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", user.getEmail(), "code", resetCode))))
                .andExpect(status().isGone());
    }

    @Test
    void resetCanBeRequestedAgainAfterSuccessfulUseWithoutReusingOldToken() throws Exception {
        User user = local("repeat-reset@example.com");
        String first = resetToken(user.getEmail());
        mvc.perform(post("/api/auth/password-reset/confirm").with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", user.getEmail(), "resetToken", first,
                        "newPassword", NEXT)))).andExpect(status().isNoContent());
        now.set(now.get().plusSeconds(60));
        String second = resetToken(user.getEmail());
        assertNotEquals(first, second);
        mvc.perform(post("/api/auth/password-reset/confirm").with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", user.getEmail(), "resetToken", first,
                        "newPassword", "another-password-123")))).andExpect(status().isBadRequest());
        mvc.perform(post("/api/auth/password-reset/confirm").with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", user.getEmail(), "resetToken", second,
                        "newPassword", "another-password-123")))).andExpect(status().isNoContent());
    }

    @Test
    void concurrentResetConfirmConsumesTokenOnlyOnce() throws Exception {
        User user = local("parallel-reset@example.com");
        String token = resetToken(user.getEmail());
        String body = json.writeValueAsString(Map.of("email", user.getEmail(), "resetToken", token,
                "newPassword", NEXT));
        var start = new java.util.concurrent.CountDownLatch(1);
        try (var pool = java.util.concurrent.Executors.newFixedThreadPool(2)) {
            var request = (java.util.concurrent.Callable<Integer>) () -> {
                start.await();
                return mvc.perform(post("/api/auth/password-reset/confirm").with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                        .andReturn().getResponse().getStatus();
            };
            var a = pool.submit(request);
            var b = pool.submit(request);
            start.countDown();
            assertEquals(java.util.Set.of(204, 400), java.util.Set.of(a.get(), b.get()));
        }
        assertTrue(passwords.matches(NEXT, users.findById(user.getId()).orElseThrow().getPasswordHash()));
    }

    @Test
    void resetDatabaseFailureRollsBackBothPasswordAndTokenConsumption() throws Exception {
        User user = local("rollback-reset@example.com");
        String token = resetToken(user.getEmail());
        String body = json.writeValueAsString(Map.of("email", user.getEmail(),
                "resetToken", token, "newPassword", NEXT));
        jdbc.execute("ALTER TABLE users ADD CONSTRAINT reject_reset_version CHECK (auth_version = 0)");
        try {
            mvc.perform(post("/api/auth/password-reset/confirm").with(csrf())
                    .contentType(MediaType.APPLICATION_JSON).content(body))
                    .andExpect(status().isInternalServerError());
        } finally {
            jdbc.execute("ALTER TABLE users DROP CONSTRAINT reject_reset_version");
        }
        assertTrue(passwords.matches(OLD, users.findById(user.getId()).orElseThrow().getPasswordHash()));
        assertNull(verifications.findByEmailAndPurpose(user.getEmail(), EmailVerificationPurpose.RESET_PASSWORD)
                .orElseThrow().getResultConsumedAt());
        mvc.perform(post("/api/auth/password-reset/confirm").with(csrf())
                .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isNoContent());
    }

    @Test
    void localGoogleAndAdminWithdrawalFollowPolicy() throws Exception {
        User local = local("leave@example.com");
        MockHttpSession session = login(local.getEmail(), OLD);
        MockHttpSession otherSession = login(local.getEmail(), OLD);
        // 배포 이전에 발급되어 인증 버전 속성이 없는 세션도 탈퇴 후 차단한다.
        otherSession.removeAttribute(com.agentmarket.backend.service.AuthSessionVersion.ATTRIBUTE);
        resetToken(local.getEmail());
        daily.saveAndFlush(new EmailVerificationDailyLimit(local.getEmail(),
                java.time.LocalDate.of(2026, 12, 2), 2));
        mvc.perform(delete("/api/users/me").with(csrf()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"confirmation\":\"DELETE_MY_ACCOUNT\"}"))
                .andExpect(status().isUnauthorized());
        mvc.perform(delete("/api/users/me").session(session).with(csrf())
                .contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isBadRequest());
        User system = users.findByEmail(User.SYSTEM_ADMIN_EMAIL).orElseThrow();
        mvc.perform(delete("/api/users/me").with(authentication(auth(system))).with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"confirmation\":\"DELETE_MY_ACCOUNT\"}"))
                .andExpect(status().isForbidden());
        mvc.perform(delete("/api/users/me").session(session).with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"confirmation\":\"DELETE_MY_ACCOUNT\",\"password\":\"wrong\"}"))
                .andExpect(status().isBadRequest());
        mvc.perform(delete("/api/users/me").session(session).with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("confirmation", "DELETE_MY_ACCOUNT",
                        "password", OLD, "userId", 999)))).andExpect(status().isNoContent());
        assertFalse(users.existsById(local.getId()));
        mvc.perform(get("/api/auth/me").session(otherSession)).andExpect(status().isUnauthorized());
        assertTrue(otherSession.isInvalid());
        assertTrue(verifications.findByEmail(local.getEmail()).isEmpty());
        assertFalse(dispatch.existsById(local.getEmail()));
        assertEquals(1, daily.findByEmailAt(local.getEmail(), now.get()).orElseThrow().getSendCount());
        assertTrue(daily.findByEmailAndSendDate(local.getEmail(), java.time.LocalDate.of(2026, 12, 2)).isEmpty());
        mvc.perform(post("/api/auth/login").with(csrf()).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", local.getEmail(), "password", OLD))))
                .andExpect(status().isUnauthorized());
        User google = users.saveAndFlush(User.google("leave-google@example.com", "leave-google-sub", "Google"));
        mvc.perform(delete("/api/users/me").with(csrf()).with(authentication(auth(google)))
                .contentType(MediaType.APPLICATION_JSON).content("{\"confirmation\":\"DELETE_MY_ACCOUNT\"}"))
                .andExpect(status().isNoContent());
        assertFalse(users.existsById(google.getId()));
        users.saveAndFlush(User.local(local.getEmail(), passwords.encode(OLD), "new account"));
        users.saveAndFlush(User.google(google.getEmail(), google.getGoogleId(), "new google"));
    }

    @Test
    void lastLoginCapableAdminCannotWithdraw() throws Exception {
        User first = local("first-admin@example.com");
        first.changeRole(UserRole.ADMIN);
        first = users.saveAndFlush(first);
        MockHttpSession session = login(first.getEmail(), OLD);
        String body = json.writeValueAsString(Map.of("confirmation", "DELETE_MY_ACCOUNT", "password", OLD));
        mvc.perform(delete("/api/users/me").session(session).with(csrf())
                .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isConflict());
        User second = local("second-admin@example.com");
        second.changeRole(UserRole.ADMIN);
        users.saveAndFlush(second);
        mvc.perform(delete("/api/users/me").session(session).with(csrf())
                .contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isNoContent());
        assertFalse(users.existsById(first.getId()));
        assertTrue(users.existsById(second.getId()));
        assertTrue(users.findByEmail(User.SYSTEM_ADMIN_EMAIL).isPresent());
    }

    @Test
    void concurrentAdminWithdrawalsLeaveOneLoginCapableAdmin() throws Exception {
        User first = local("parallel-admin-a@example.com");
        first.changeRole(UserRole.ADMIN);
        first = users.saveAndFlush(first);
        User second = local("parallel-admin-b@example.com");
        second.changeRole(UserRole.ADMIN);
        second = users.saveAndFlush(second);
        MockHttpSession firstSession = login(first.getEmail(), OLD);
        MockHttpSession secondSession = login(second.getEmail(), OLD);
        String body = json.writeValueAsString(Map.of("confirmation", "DELETE_MY_ACCOUNT", "password", OLD));
        var start = new java.util.concurrent.CountDownLatch(1);
        try (var pool = java.util.concurrent.Executors.newFixedThreadPool(2)) {
            var firstCall = pool.submit((java.util.concurrent.Callable<Integer>) () -> {
                start.await();
                return mvc.perform(delete("/api/users/me").session(firstSession).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                        .andReturn().getResponse().getStatus();
            });
            var secondCall = pool.submit((java.util.concurrent.Callable<Integer>) () -> {
                start.await();
                return mvc.perform(delete("/api/users/me").session(secondSession).with(csrf())
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                        .andReturn().getResponse().getStatus();
            });
            start.countDown();
            assertEquals(java.util.Set.of(204, 409), java.util.Set.of(firstCall.get(), secondCall.get()));
        }
        assertEquals(1, users.countByRoleAndProviderIn(UserRole.ADMIN,
                List.of(AuthProvider.LOCAL, AuthProvider.GOOGLE)));
    }

    private User local(String email) {
        return users.saveAndFlush(User.local(email, passwords.encode(OLD), "before"));
    }

    private MockHttpSession login(String email, String password) throws Exception {
        var result = mvc.perform(post("/api/auth/login").with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", email, "password", password))))
                .andExpect(status().isOk()).andReturn();
        return (MockHttpSession) result.getRequest().getSession(false);
    }

    private UsernamePasswordAuthenticationToken auth(User user) {
        return UsernamePasswordAuthenticationToken.authenticated(user.getId(), null,
                List.of(new SimpleGrantedAuthority("ROLE_" + user.getRole().name())));
    }

    private String resetToken(String email) throws Exception {
        mvc.perform(post("/api/auth/password-reset/send-code").with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", email))))
                .andExpect(status().isAccepted());
        var result = mvc.perform(post("/api/auth/password-reset/verify-code").with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", email, "code", codes.getLast()))))
                .andExpect(status().isOk()).andReturn();
        return json.readTree(result.getResponse().getContentAsString()).get("resetToken").asText();
    }
}
