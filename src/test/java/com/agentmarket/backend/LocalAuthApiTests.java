package com.agentmarket.backend;

import com.agentmarket.backend.entity.EmailVerificationPurpose;
import com.agentmarket.backend.entity.User;
import com.agentmarket.backend.repository.EmailDispatchStateRepository;
import com.agentmarket.backend.repository.EmailVerificationDailyLimitRepository;
import com.agentmarket.backend.repository.EmailVerificationRepository;
import com.agentmarket.backend.repository.UserRepository;
import com.agentmarket.backend.dto.SignupRequest;
import com.agentmarket.backend.exception.AccountAuthException;
import com.agentmarket.backend.service.EmailSender;
import com.agentmarket.backend.service.LocalAccountService;
import jakarta.servlet.http.HttpSession;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import tools.jackson.databind.ObjectMapper;

import java.time.Clock;
import java.time.Instant;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@TestPropertySource(properties = "EMAIL_HMAC_SECRET=test-secret-for-hmac-at-least-thirty-two-bytes")
class LocalAuthApiTests {
    private final AtomicReference<Instant> now = new AtomicReference<>();
    private final CopyOnWriteArrayList<String> codes = new CopyOnWriteArrayList<>();

    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired UserRepository users;
    @Autowired EmailVerificationRepository verifications;
    @Autowired EmailVerificationDailyLimitRepository limits;
    @Autowired EmailDispatchStateRepository dispatches;
    @Autowired PasswordEncoder passwords;
    @Autowired LocalAccountService accounts;
    @MockitoBean EmailSender sender;
    @MockitoBean Clock clock;

    @BeforeEach
    void resetState() {
        users.deleteAll();
        verifications.deleteAll();
        limits.deleteAll();
        dispatches.deleteAll();
        reset(sender, clock);
        codes.clear();
        now.set(Instant.parse("2026-12-03T00:00:00Z"));
        when(clock.instant()).thenAnswer(invocation -> now.get());
        doAnswer(invocation -> {
            codes.add(invocation.getArgument(2));
            return null;
        }).when(sender).send(anyString(), any(), anyString());
    }

    @Test
    void signupRequiresVerifiedMatchingTokenAndStoresBcryptUser() throws Exception {
        String token = verifiedToken(" One@Example.com ", "SIGNUP");
        mvc.perform(signup(" one@example.com ", "correct-password-123", "tester", token))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.email").value("one@example.com"))
                .andExpect(jsonPath("$.provider").value("LOCAL"))
                .andExpect(jsonPath("$.role").value("USER"))
                .andExpect(jsonPath("$.passwordHash").doesNotExist())
                .andExpect(jsonPath("$.googleId").doesNotExist());
        User user = users.findByEmail("one@example.com").orElseThrow();
        assertTrue(passwords.matches("correct-password-123", user.getPasswordHash()));
        assertNotEquals("correct-password-123", user.getPasswordHash());
        assertNotNull(verifications.findByEmailAndPurpose("one@example.com", EmailVerificationPurpose.SIGNUP)
                .orElseThrow().getResultConsumedAt());
    }

    @Test
    void rejectsUnverifiedWrongEmailAndWrongPurpose() throws Exception {
        mvc.perform(signup("unverified@example.com", "correct-password-123", "tester", "bad"))
                .andExpect(status().isBadRequest());
        String token = verifiedToken("verified@example.com", "SIGNUP");
        mvc.perform(signup("other@example.com", "correct-password-123", "tester", token))
                .andExpect(status().isBadRequest());
        // 재설정 코드는 기존 LOCAL 계정에만 발급된다.
        users.saveAndFlush(User.local("reset@example.com", passwords.encode("correct-password-123"), "reset"));
        String resetToken = verifiedToken("reset@example.com", "RESET_PASSWORD");
        mvc.perform(signup("reset@example.com", "correct-password-123", "tester", resetToken))
                .andExpect(status().isBadRequest());
        assertEquals(1, users.count());
    }

    @Test
    void rejectsExpiredAndReusedResult() throws Exception {
        String token = verifiedToken("expired@example.com", "SIGNUP");
        now.set(now.get().plusSeconds(900));
        mvc.perform(signup("expired@example.com", "correct-password-123", "tester", token))
                .andExpect(status().isGone());
        now.set(now.get().minusSeconds(1));
        mvc.perform(signup("expired@example.com", "correct-password-123", "tester", token))
                .andExpect(status().isCreated());
        mvc.perform(signup("expired@example.com", "correct-password-123", "tester", token))
                .andExpect(status().isBadRequest());
    }

    @Test
    void rejectsDuplicateLocalAndGoogleEmail() throws Exception {
        String token = verifiedToken("duplicate@example.com", "SIGNUP");
        users.saveAndFlush(User.local("duplicate@example.com", passwords.encode("correct-password-123"), "existing"));
        mvc.perform(signup("duplicate@example.com", "correct-password-123", "tester", token))
                .andExpect(status().isConflict());
        assertNull(verifications.findByEmailAndPurpose("duplicate@example.com", EmailVerificationPurpose.SIGNUP)
                .orElseThrow().getResultConsumedAt());
        users.deleteAll();
        users.saveAndFlush(User.google("duplicate@example.com", "google-sub-1", "google"));
        mvc.perform(signup("duplicate@example.com", "correct-password-123", "tester", token))
                .andExpect(status().isConflict());
    }

    @Test
    void concurrentSignupCreatesOneUserAndConsumesResultOnce() throws Exception {
        String token = verifiedToken("race-signup@example.com", "SIGNUP");
        SignupRequest input = new SignupRequest("race-signup@example.com",
                "correct-password-123", "tester", token);
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var futures = new java.util.ArrayList<java.util.concurrent.Future<Boolean>>();
            for (int i = 0; i < 2; i++) {
                futures.add(executor.submit(() -> {
                    ready.countDown();
                    start.await();
                    try {
                        accounts.signup(input);
                        return true;
                    } catch (AccountAuthException exception) {
                        return false;
                    }
                }));
            }
            assertTrue(ready.await(5, TimeUnit.SECONDS));
            start.countDown();
            int successes = 0;
            for (var future : futures) if (future.get(10, TimeUnit.SECONDS)) successes++;
            assertEquals(1, successes);
        }
        assertEquals(1, users.count());
        assertNotNull(verifications.findByEmailAndPurpose("race-signup@example.com",
                EmailVerificationPurpose.SIGNUP).orElseThrow().getResultConsumedAt());
    }

    @Test
    void rejectsInvalidSignupAndClientRole() throws Exception {
        String token = verifiedToken("role@example.com", "SIGNUP");
        mvc.perform(post("/api/auth/signup").with(csrf()).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", "role@example.com", "password",
                        "short", "nickname", "tester", "verificationToken", token, "role", "ADMIN"))))
                .andExpect(status().isBadRequest());
        mvc.perform(post("/api/auth/signup").with(csrf()).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", "role@example.com", "password",
                        "correct-password-123", "nickname", "tester", "verificationToken", token, "role", "ADMIN"))))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.role").value("USER"));
    }

    @Test
    void reservedSystemEmailCannotBeUsedForSignupWithCaseOrSpaces() throws Exception {
        mvc.perform(post("/api/auth/signup").with(csrf()).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of(
                        "email", "  SYSTEM-ADMIN@INTERNAL.INVALID  ",
                        "password", "correct-password-123",
                        "nickname", "SYSTEM_ADMIN",
                        "verificationToken", "a".repeat(43),
                        "provider", "SYSTEM",
                        "role", "ADMIN"))))
                .andExpect(status().isConflict());
        assertEquals(0, users.count());
    }

    @Test
    void loginPersistsSessionAndMeReadsDatabase() throws Exception {
        createUser("login@example.com");
        MvcResult login = mvc.perform(login(" LOGIN@example.com ", "correct-password-123"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.email").value("login@example.com"))
                .andExpect(jsonPath("$.passwordHash").doesNotExist())
                .andReturn();
        HttpSession session = login.getRequest().getSession(false);
        assertNotNull(session);
        assertEquals(86400, session.getMaxInactiveInterval());
        mvc.perform(get("/api/auth/me").session((MockHttpSession) session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.nickname").value("tester"));
    }

    @Test
    void loginFailureUsesSameMessageAndAnonymousMeIsUnauthorized() throws Exception {
        createUser("login@example.com");
        String wrong = mvc.perform(login("login@example.com", "wrong-password"))
                .andExpect(status().isUnauthorized()).andReturn().getResponse().getContentAsString();
        String missing = mvc.perform(login("missing@example.com", "wrong-password"))
                .andExpect(status().isUnauthorized()).andReturn().getResponse().getContentAsString();
        assertEquals(json.readTree(wrong).get("message").asText(),
                json.readTree(missing).get("message").asText());
        users.saveAndFlush(User.google("google@example.com", "sub-2", "google"));
        mvc.perform(login("google@example.com", "wrong-password")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/auth/me")).andExpect(status().isUnauthorized());
    }

    @Test
    void logoutInvalidatesSessionAndCookie() throws Exception {
        createUser("logout@example.com");
        MvcResult result = mvc.perform(login("logout@example.com", "correct-password-123"))
                .andExpect(status().isOk()).andReturn();
        MockHttpSession session = (MockHttpSession) result.getRequest().getSession(false);
        mvc.perform(post("/api/auth/logout").session(session).with(csrf()))
                .andExpect(status().isNoContent())
                .andExpect(header().string("Set-Cookie", org.hamcrest.Matchers.containsString("Max-Age=0")));
        assertTrue(session.isInvalid());
        mvc.perform(get("/api/auth/me")).andExpect(status().isUnauthorized());
    }

    @Test
    void loginRotatesExistingSessionIdAndExpiredSessionCannotAuthenticate() throws Exception {
        createUser("rotate@example.com");
        MvcResult csrf = mvc.perform(get("/api/auth/csrf")).andExpect(status().isOk()).andReturn();
        MockHttpSession session = (MockHttpSession) csrf.getRequest().getSession(false);
        assertNotNull(session);
        String before = session.getId();
        mvc.perform(login("rotate@example.com", "correct-password-123").session(session))
                .andExpect(status().isOk());
        assertNotEquals(before, session.getId());
        session.invalidate();
        mvc.perform(get("/api/auth/me")).andExpect(status().isUnauthorized());
    }

    @Test
    void csrfAndCorsRestrictRequestsButPublicAgentsStayAvailable() throws Exception {
        mvc.perform(post("/api/auth/login").contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"x@example.com\",\"password\":\"guess\"}"))
                .andExpect(status().isForbidden());
        mvc.perform(options("/api/auth/login").header("Origin", "https://unauthorized.example")
                .header("Access-Control-Request-Method", "POST"))
                .andExpect(status().isForbidden());
        mvc.perform(options("/api/auth/login").header("Origin", "http://localhost:5173")
                .header("Access-Control-Request-Method", "POST"))
                .andExpect(status().isOk())
                .andExpect(header().string("Access-Control-Allow-Credentials", "true"));
        mvc.perform(get("/api/agents")).andExpect(status().isOk());
        mvc.perform(get("/api/mcp/agents")).andExpect(status().isOk());
    }

    private String verifiedToken(String email, String purpose) throws Exception {
        mvc.perform(post("/api/auth/email/send-code").with(csrf()).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", email, "purpose", purpose))))
                .andExpect(status().isAccepted());
        MvcResult result = mvc.perform(post("/api/auth/email/verify-code").with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", email, "purpose", purpose, "code", codes.getLast()))))
                .andExpect(status().isOk()).andReturn();
        return json.readTree(result.getResponse().getContentAsString()).get("verificationToken").asText();
    }

    private org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder signup(
            String email, String password, String nickname, String token) throws Exception {
        return post("/api/auth/signup").with(csrf()).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", email, "password", password,
                        "nickname", nickname, "verificationToken", token)));
    }

    private org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder login(
            String email, String password) throws Exception {
        return post("/api/auth/login").with(csrf()).contentType(MediaType.APPLICATION_JSON)
                .content(json.writeValueAsBytes(Map.of("email", email, "password", password)));
    }

    private void createUser(String email) {
        users.saveAndFlush(User.local(email, passwords.encode("correct-password-123"), "tester"));
    }
}
