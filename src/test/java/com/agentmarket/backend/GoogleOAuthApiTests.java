package com.agentmarket.backend;

import com.agentmarket.backend.dto.UserResponse;
import com.agentmarket.backend.entity.AuthProvider;
import com.agentmarket.backend.entity.User;
import com.agentmarket.backend.entity.UserRole;
import com.agentmarket.backend.repository.UserRepository;
import com.agentmarket.backend.service.GoogleOAuthAccountService;
import com.agentmarket.backend.service.GoogleOAuthException;
import com.agentmarket.backend.service.GoogleOAuthFailureHandler;
import com.agentmarket.backend.service.GoogleOAuthRedirects;
import com.agentmarket.backend.service.GoogleOAuthSuccessHandler;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.oauth2.client.authentication.OAuth2AuthenticationToken;
import org.springframework.security.oauth2.client.registration.ClientRegistrationRepository;
import org.springframework.security.oauth2.core.oidc.OidcIdToken;
import org.springframework.security.oauth2.core.oidc.user.DefaultOidcUser;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
@TestPropertySource(properties = {
        "GOOGLE_CLIENT_ID=mock-client",
        "GOOGLE_CLIENT_SECRET=mock-secret",
        "app.oauth.frontend-success-url=http://localhost:5173/auth/success",
        "app.oauth.frontend-failure-url=http://localhost:5173/auth/failure"
})
class GoogleOAuthApiTests {
    @Autowired GoogleOAuthAccountService accounts;
    @Autowired GoogleOAuthSuccessHandler success;
    @Autowired GoogleOAuthFailureHandler failure;
    @Autowired GoogleOAuthRedirects redirects;
    @Autowired UserRepository users;
    @Autowired MockMvc mvc;
    @Autowired ClientRegistrationRepository registrations;
    @Autowired PasswordEncoder passwords;

    @BeforeEach
    void cleanUsers() {
        users.deleteAll();
    }

    @Test
    void startsOfficialGoogleOidcFlowWithState() throws Exception {
        var google = registrations.findByRegistrationId("google");
        assertNotNull(google);
        assertTrue(google.getScopes().contains("openid"));
        assertEquals("https://accounts.google.com", google.getProviderDetails().getIssuerUri());
        MvcResult result = mvc.perform(get("/oauth2/authorization/google"))
                .andExpect(status().is3xxRedirection())
                .andExpect(header().string("Location",
                        org.hamcrest.Matchers.startsWith("https://accounts.google.com/")))
                .andReturn();
        String location = result.getResponse().getHeader("Location");
        assertTrue(location.contains("state="));
        assertTrue(location.contains("client_id=mock-client"));
        assertNotNull(result.getRequest().getSession(false));
    }

    @Test
    void createsGoogleUserFromVerifiedIdToken() {
        UserResponse result = accounts.resolve(token("sub-one", " New@Example.com ", true, "Google Name"));
        User saved = users.findById(result.id()).orElseThrow();
        assertEquals("new@example.com", saved.getEmail());
        assertEquals("sub-one", saved.getGoogleId());
        assertEquals(AuthProvider.GOOGLE, saved.getProvider());
        assertNull(saved.getPasswordHash());
        assertEquals(UserRole.USER, saved.getRole());
        assertEquals("Google Name", saved.getNickname());
        assertNotNull(saved.getCreatedAt());
        assertNotNull(saved.getUpdatedAt());
    }

    @Test
    void usesSafeNicknameWhenGoogleNameIsMissingOrInvalid() {
        assertEquals("Google 사용자", accounts.resolve(token("sub-empty", "one@example.com", true, null)).nickname());
        assertEquals("Google 사용자", accounts.resolve(
                token("sub-long", "two@example.com", true, "x".repeat(81))).nickname());
    }

    @Test
    void repeatLoginKeepsIdNicknameAndAdminRole() {
        User initial = users.saveAndFlush(User.google("same@example.com", "stable-sub", "Chosen"));
        initial.changeRole(UserRole.ADMIN);
        users.saveAndFlush(initial);
        UserResponse result = accounts.resolve(token("stable-sub", "same@example.com", true, "Changed Name"));
        assertEquals(initial.getId(), result.id());
        assertEquals("Chosen", result.nickname());
        assertEquals(UserRole.ADMIN, result.role());
        assertEquals(1, users.count());
    }

    @Test
    void rejectsUnverifiedMissingIdentityAndChangedEmail() {
        assertCode(GoogleOAuthException.Code.INVALID_IDENTITY,
                token("sub-false", "false@example.com", false, "Name"));
        assertCode(GoogleOAuthException.Code.INVALID_IDENTITY,
                token(null, "missing-sub@example.com", true, "Name"));
        assertCode(GoogleOAuthException.Code.INVALID_IDENTITY,
                token("", "empty-sub@example.com", true, "Name"));
        assertCode(GoogleOAuthException.Code.INVALID_IDENTITY,
                token("missing-email", null, true, "Name"));
        users.saveAndFlush(User.google("old@example.com", "old-sub", "Chosen"));
        assertCode(GoogleOAuthException.Code.EMAIL_CHANGED,
                token("old-sub", "new@example.com", true, "Name"));
        assertEquals("old@example.com", users.findByGoogleId("old-sub").orElseThrow().getEmail());
    }

    @Test
    void rejectsLocalEmailAndDifferentGoogleSubWithoutLinking() {
        User local = users.saveAndFlush(User.local("local@example.com",
                "$2a$10$8ByLSxL1KM5PahYEj4EtK.r80AAdXLbQeCc9RxV9ZLd5e1aQRA6Y2", "Local"));
        assertCode(GoogleOAuthException.Code.ACCOUNT_CONFLICT,
                token("new-sub", "local@example.com", true, "Google"));
        assertEquals(AuthProvider.LOCAL, users.findById(local.getId()).orElseThrow().getProvider());
        users.saveAndFlush(User.google("google@example.com", "original-sub", "First"));
        assertCode(GoogleOAuthException.Code.ACCOUNT_CONFLICT,
                token("other-sub", "google@example.com", true, "Other"));
        assertEquals(2, users.count());
    }

    @Test
    void reservedSystemEmailCannotBecomeGoogleAccountEvenWhenRowIsAbsent() {
        assertCode(GoogleOAuthException.Code.ACCOUNT_CONFLICT,
                token("new-system-sub", " SYSTEM-ADMIN@INTERNAL.INVALID ", true, "SYSTEM_ADMIN"));
        assertEquals(0, users.count());
    }

    @Test
    void simultaneousFirstLoginsCreateOneAccount() throws Exception {
        OidcIdToken identity = token("race-sub", "race@example.com", true, "Google");
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        try (var executor = Executors.newFixedThreadPool(2)) {
            var futures = new java.util.ArrayList<java.util.concurrent.Future<UserResponse>>();
            for (int i = 0; i < 2; i++) {
                futures.add(executor.submit(() -> {
                    ready.countDown();
                    start.await();
                    return accounts.resolve(identity);
                }));
            }
            assertTrue(ready.await(5, TimeUnit.SECONDS));
            start.countDown();
            UserResponse first = futures.get(0).get(10, TimeUnit.SECONDS);
            UserResponse second = futures.get(1).get(10, TimeUnit.SECONDS);
            assertEquals(first.id(), second.id());
        }
        assertEquals(1, users.count());
    }

    @Test
    void successHandlerUsesCommonSessionMeCsrfAndLogout() throws Exception {
        MockHttpSession session = new MockHttpSession();
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/login/oauth2/code/google");
        request.setSession(session);
        request.addParameter("redirect", "https://evil.example/");
        MockHttpServletResponse response = new MockHttpServletResponse();
        success.onAuthenticationSuccess(request, response,
                authentication(token("session-sub", "session@example.com", true, "Google User")));
        assertEquals("http://localhost:5173/auth/success", response.getRedirectedUrl());
        assertEquals(86400, session.getMaxInactiveInterval());
        mvc.perform(get("/api/auth/me").session(session))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.email").value("session@example.com"))
                .andExpect(jsonPath("$.provider").value("GOOGLE"))
                .andExpect(jsonPath("$.googleId").doesNotExist())
                .andExpect(jsonPath("$.passwordHash").doesNotExist());
        mvc.perform(get("/api/auth/csrf").session(session))
                .andExpect(status().isOk()).andExpect(jsonPath("$.token").isNotEmpty());
        mvc.perform(post("/api/auth/logout").session(session).with(csrf()))
                .andExpect(status().isNoContent());
        assertTrue(session.isInvalid());
        mvc.perform(get("/api/auth/me")).andExpect(status().isUnauthorized());
    }

    @Test
    void accountConflictRedirectsWithSafeCodeAndNoSession() throws Exception {
        users.saveAndFlush(User.google("conflict@example.com", "original-sub", "First"));
        MockHttpSession session = new MockHttpSession();
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/login/oauth2/code/google");
        request.setSession(session);
        MockHttpServletResponse response = new MockHttpServletResponse();
        success.onAuthenticationSuccess(request, response,
                authentication(token("different-sub", "conflict@example.com", true, "Other")));
        assertEquals("http://localhost:5173/auth/failure?error=account_conflict", response.getRedirectedUrl());
        assertTrue(session.isInvalid());
        assertFalse(response.getRedirectedUrl().contains("different-sub"));
        assertEquals(1, users.count());
    }

    @Test
    void invalidOauthStateUsesFailureRedirectWithoutCallingGoogle() throws Exception {
        MvcResult start = mvc.perform(get("/oauth2/authorization/google"))
                .andExpect(status().is3xxRedirection()).andReturn();
        MockHttpSession session = (MockHttpSession) start.getRequest().getSession(false);
        mvc.perform(get("/login/oauth2/code/google").session(session)
                        .param("code", "mock-code").param("state", "invalid-state"))
                .andExpect(status().is3xxRedirection())
                .andExpect(header().string("Location",
                        "http://localhost:5173/auth/failure?error=oauth_failed"));
    }

    @Test
    void configuredRedirectsRejectOpenRedirectTargets() {
        assertThrows(IllegalStateException.class, () -> new GoogleOAuthRedirects(
                "https://evil.example/", "http://localhost:5173/auth/failure", "http://localhost:5173"));
        assertThrows(IllegalStateException.class, () -> new GoogleOAuthRedirects(
                "http://localhost:5173/auth/success?next=https://evil.example/",
                "http://localhost:5173/auth/failure", "http://localhost:5173"));
    }

    @Test
    void localLoginAndJsonUnauthorizedRemainAvailableWhenGoogleIsConfigured() throws Exception {
        users.saveAndFlush(User.local("local-login@example.com",
                passwords.encode("correct-password-123"), "Local"));
        mvc.perform(get("/api/auth/me"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.status").value(401));
        MvcResult login = mvc.perform(post("/api/auth/login").with(csrf())
                        .contentType(org.springframework.http.MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"local-login@example.com\",\"password\":\"correct-password-123\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.provider").value("LOCAL"))
                .andReturn();
        mvc.perform(get("/api/auth/me")
                        .session((MockHttpSession) login.getRequest().getSession(false)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.provider").value("LOCAL"));
    }

    private void assertCode(GoogleOAuthException.Code expected, OidcIdToken identity) {
        GoogleOAuthException exception = assertThrows(GoogleOAuthException.class,
                () -> accounts.resolve(identity));
        assertEquals(expected, exception.getCode());
    }

    private OAuth2AuthenticationToken authentication(OidcIdToken identity) {
        DefaultOidcUser principal = new DefaultOidcUser(
                List.of(new SimpleGrantedAuthority("OIDC_USER")), identity);
        return new OAuth2AuthenticationToken(principal, principal.getAuthorities(), "google");
    }

    private OidcIdToken token(String sub, String email, Boolean verified, String name) {
        Map<String, Object> claims = new HashMap<>();
        if (sub != null) claims.put("sub", sub);
        if (email != null) claims.put("email", email);
        if (verified != null) claims.put("email_verified", verified);
        if (name != null) claims.put("name", name);
        claims.put("iss", "https://accounts.google.com");
        claims.put("aud", "mock-client");
        return new OidcIdToken("mock-token", Instant.parse("2026-12-03T00:00:00Z"),
                Instant.parse("2026-12-03T01:00:00Z"), claims);
    }
}
