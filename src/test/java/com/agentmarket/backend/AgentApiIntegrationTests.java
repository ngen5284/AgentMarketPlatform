package com.agentmarket.backend;

import com.agentmarket.backend.entity.Agent;
import com.agentmarket.backend.entity.User;
import com.agentmarket.backend.entity.UserRole;
import com.agentmarket.backend.entity.AuthProvider;
import com.agentmarket.backend.repository.AgentRepository;
import com.agentmarket.backend.repository.AgentVersionRepository;
import com.agentmarket.backend.repository.AgentReportRepository;
import com.agentmarket.backend.repository.UserRepository;
import com.agentmarket.backend.service.SystemAgentOwnershipMigration;
import com.agentmarket.backend.service.AgentVersionService;
import com.agentmarket.backend.service.AgentReportService;
import com.agentmarket.backend.dto.AgentReportCreateRequest;
import com.agentmarket.backend.entity.AgentReportReason;
import com.agentmarket.backend.exception.AgentReportConflictException;
import com.agentmarket.backend.service.AgentFileStorageService;
import com.agentmarket.backend.exception.AgentVersionConflictException;
import com.agentmarket.backend.exception.AgentFileException;
import com.agentmarket.backend.service.GoogleOAuthAccountService;
import com.agentmarket.backend.service.GoogleOAuthException;
import com.agentmarket.backend.service.GoogleOAuthSuccessHandler;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.oauth2.client.authentication.OAuth2AuthenticationToken;
import org.springframework.security.oauth2.core.oidc.OidcIdToken;
import org.springframework.security.oauth2.core.oidc.user.DefaultOidcUser;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockMultipartHttpServletRequestBuilder;
import tools.jackson.databind.ObjectMapper;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.time.Instant;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import java.util.zip.GZIPOutputStream;

import static org.hamcrest.Matchers.containsString;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.setup.SecurityMockMvcConfigurers.springSecurity;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.authentication;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.doReturn;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class AgentApiIntegrationTests {
    // 실제 개발용 저장소와 분리된 임시 디렉터리를 사용한다.
    private static final Path STORAGE = createTestStorage();

    @DynamicPropertySource
    static void storageProperty(DynamicPropertyRegistry registry) {
        registry.add("agent.storage.location", () -> STORAGE.toString());
    }

    @Autowired private WebApplicationContext webContext;
    @Autowired private MockMvc rawMvc;
    private MockMvc mockMvc;
    @Autowired private ObjectMapper objectMapper;
    @Autowired private AgentRepository agentRepository;
    @Autowired private AgentVersionRepository versionRepository;
    @Autowired private AgentReportRepository reportRepository;
    @Autowired private UserRepository users;
    @Autowired private PasswordEncoder passwords;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private SystemAgentOwnershipMigration migration;
    @Autowired private AgentVersionService versionService;
    @Autowired private AgentReportService reportService;
    @MockitoSpyBean private AgentFileStorageService fileStorage;
    @Autowired private PlatformTransactionManager transactionManager;
    @Autowired private GoogleOAuthAccountService googleAccounts;
    @Autowired private GoogleOAuthSuccessHandler googleSuccess;
    private User owner;

    @BeforeEach
    void clearDatabase() {
        // 기존 Agent 요청도 실제 CSRF 검사를 통과하도록 토큰을 첨부한다.
        reportRepository.deleteAll();
        agentRepository.deleteAll();
        migration.migrate();
        owner = users.findByEmail("agent-fixture@example.com")
                .orElseGet(() -> users.saveAndFlush(User.local("agent-fixture@example.com",
                        passwords.encode("test-password-123"), "agent-fixture")));
        owner.changeNickname("agent-fixture");
        owner = users.saveAndFlush(owner);
        var actor = UsernamePasswordAuthenticationToken.authenticated(owner.getId(), null,
                List.of(new SimpleGrantedAuthority("ROLE_USER")));
        mockMvc = MockMvcBuilders.webAppContextSetup(webContext).apply(springSecurity())
                .defaultRequest(get("/").with(csrf()).with(authentication(actor))).build();
        try (var paths = Files.list(STORAGE)) {
            for (Path path : paths.toList()) {
                Files.deleteIfExists(path);
            }
        } catch (IOException exception) {
            throw new IllegalStateException(exception);
        }
    }

    @AfterAll
    static void removeTestStorage() throws IOException {
        try (var paths = Files.walk(STORAGE)) {
            for (Path path : paths.sorted(Comparator.reverseOrder()).toList()) {
                Files.deleteIfExists(path);
            }
        }
    }

    @Test
    void createsAgentAndStoresOriginalFile() throws Exception {
        byte[] zip = zipBytes();
        mockMvc.perform(register("saved_agent", packageFile("agent.zip", zip)))
                .andExpect(status().isCreated())
                .andExpect(header().string("Location", "/api/agents/saved_agent"))
                .andExpect(jsonPath("$.id").value("saved_agent"))
                .andExpect(jsonPath("$.version").value("1.0.0"))
                .andExpect(jsonPath("$.author").value("agent-fixture"))
                .andExpect(jsonPath("$.inputSchema.properties.text.type").value("string"));
        Agent agent = agentRepository.findById("saved_agent").orElseThrow();
        assertEquals("agent.zip", agent.getPackageFileName());
        assertEquals(zip.length, agent.getPackageFileSize());
        assertTrue(agent.getPackageStorageKey().endsWith(".zip"));
        assertFalse(agent.getPackageStorageKey().contains("agent.zip"));
        assertArrayEquals(zip, Files.readAllBytes(STORAGE.resolve(agent.getPackageStorageKey())));
    }

    @Test
    void downloadsExactlyUploadedBytesWithOriginalName() throws Exception {
        byte[] zip = zipBytes();
        createAgent("download_agent", packageFile("original.zip", zip));
        MvcResult result = mockMvc.perform(get("/api/agents/download_agent/download"))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Disposition", containsString("original.zip")))
                .andExpect(header().string("Content-Length", Integer.toString(zip.length)))
                .andExpect(header().string("Content-Type", "application/zip"))
                .andReturn();
        assertArrayEquals(zip, result.getResponse().getContentAsByteArray());
    }

    @Test
    void successfulRawMvcDownloadIncrementsCountAfterBodyTransfer() throws Exception {
        byte[] zip = zipBytes();
        createAgent("count_probe", packageFile("original.zip", zip));
        assertEquals(0, agentRepository.findById("count_probe").orElseThrow().getDownloadCount());
        MvcResult transferred = rawMvc.perform(get("/api/agents/count_probe/download"))
                .andExpect(status().isOk()).andReturn();
        assertFalse(transferred.getRequest().isAsyncStarted());
        assertArrayEquals(zip, transferred.getResponse().getContentAsByteArray());
        assertEquals(1, agentRepository.findById("count_probe").orElseThrow().getDownloadCount());
    }

    @Test
    void legacyAgentStartsAtZeroAndDatabaseRejectsNegativeCount() {
        agentRepository.saveAndFlush(legacyAgent("legacy_counter"));
        assertEquals(0, agentRepository.findById("legacy_counter").orElseThrow().getDownloadCount());
        assertThrows(DataIntegrityViolationException.class,
                () -> jdbc.update("update agents set download_count = -1 where id = ?", "legacy_counter"));
        assertEquals(0, agentRepository.findById("legacy_counter").orElseThrow().getDownloadCount());
    }

    @Test
    void listCombinesKeywordModelAndBooleanFiltersWithoutChangingArrayResponse() throws Exception {
        createConfiguredAgent("pdf_alpha", "PDF Finder", "Extract pages", " GPT ", false, true);
        createConfiguredAgent("pdf_beta", "Browser Helper", "PDF summary", "gpt", true, false);
        createConfiguredAgent("other", "Other", "Unrelated", "Claude", false, true);
        rawMvc.perform(get("/api/agents").param("keyword", "  pDf  "))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(2));
        rawMvc.perform(get("/api/agents").param("keyword", "   "))
                .andExpect(jsonPath("$.length()").value(3));
        rawMvc.perform(get("/api/agents").param("requiredModel", "  GpT  "))
                .andExpect(jsonPath("$.length()").value(2));
        rawMvc.perform(get("/api/agents").param("mcpSupport", "true"))
                .andExpect(jsonPath("$.length()").value(1)).andExpect(jsonPath("$[0].id").value("pdf_beta"));
        rawMvc.perform(get("/api/agents").param("mcpSupport", "false"))
                .andExpect(jsonPath("$.length()").value(2));
        rawMvc.perform(get("/api/agents").param("browserSupport", "true"))
                .andExpect(jsonPath("$.length()").value(2));
        rawMvc.perform(get("/api/agents").param("browserSupport", "false"))
                .andExpect(jsonPath("$.length()").value(1)).andExpect(jsonPath("$[0].id").value("pdf_beta"));
        rawMvc.perform(get("/api/agents").param("keyword", "PDF").param("requiredModel", "gpt")
                        .param("mcpSupport", "true").param("sort", "name"))
                .andExpect(jsonPath("$.length()").value(1)).andExpect(jsonPath("$[0].id").value("pdf_beta"));
        rawMvc.perform(get("/api/agents").param("requiredModel", "missing"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        rawMvc.perform(get("/api/agents").param("sort", "unknown"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.status").value(400));
        rawMvc.perform(get("/api/agents").param("mcpSupport", "maybe"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.status").value(400));
    }

    @Test
    void latestUsesReleaseTimeWhileNameAndPopularUseStableIdTies() throws Exception {
        createConfiguredAgent("zeta", "same", "z", "GPT", false, true);
        createConfiguredAgent("alpha", "Same", "a", "GPT", false, true);
        createConfiguredAgent("middle", "Beta", "m", "GPT", false, true);
        jdbc.update("update agents set released_at = ? where id = ?",
                java.sql.Timestamp.valueOf("2026-01-01 00:00:00"), "alpha");
        for (String id : List.of("middle", "zeta")) {
            jdbc.update("update agents set released_at = ? where id = ?",
                    java.sql.Timestamp.valueOf("2026-01-02 00:00:00"), id);
        }
        Map<String, Object> display = validUpdateRequest();
        display.put("agentName", "Same");
        display.put("requiredModel", "GPT");
        display.put("browserSupport", true);
        mockMvc.perform(put("/api/agents/alpha").contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsBytes(display))).andExpect(status().isOk());
        rawMvc.perform(get("/api/agents"))
                .andExpect(jsonPath("$[0].id").value("middle"))
                .andExpect(jsonPath("$[1].id").value("zeta"))
                .andExpect(jsonPath("$[2].id").value("alpha"));
        rawMvc.perform(get("/api/agents").param("sort", "name"))
                .andExpect(jsonPath("$[0].id").value("middle"))
                .andExpect(jsonPath("$[1].id").value("alpha"))
                .andExpect(jsonPath("$[2].id").value("zeta"));
        rawMvc.perform(get("/api/agents").param("sort", "popular"))
                .andExpect(jsonPath("$[0].id").value("alpha"))
                .andExpect(jsonPath("$[1].id").value("middle"))
                .andExpect(jsonPath("$[2].id").value("zeta"));
        Map<String, Object> next = validCreateRequest("alpha");
        next.put("version", "1.1.0");
        mockMvc.perform(release("alpha", next, packageFile("next.zip", zipBytes("next"))))
                .andExpect(status().isCreated());
        rawMvc.perform(get("/api/agents").param("sort", "latest"))
                .andExpect(jsonPath("$[0].id").value("alpha"));
    }

    @Test
    void currentAndArchivedDownloadsShareOneCountAcrossReleasesAndDisplayEdits() throws Exception {
        Map<String, Object> initial = validCreateRequest("counted_versions");
        initial.put("downloadCount", 9999);
        mockMvc.perform(multipart("/api/agents").file(agentPart(initial))
                .file(packageFile("first.zip", zipBytes("first")))).andExpect(status().isCreated())
                .andExpect(jsonPath("$.downloadCount").value(0));
        rawMvc.perform(get("/api/agents/counted_versions/download")).andExpect(status().isOk());
        rawMvc.perform(get("/api/agents/counted_versions/download")).andExpect(status().isOk());
        assertEquals(2, agentRepository.findById("counted_versions").orElseThrow().getDownloadCount());

        Map<String, Object> next = validCreateRequest("counted_versions");
        next.put("version", "1.1.0");
        next.put("downloadCount", 0);
        mockMvc.perform(release("counted_versions", next, packageFile("second.zip", zipBytes("second"))))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.downloadCount").value(2));
        rawMvc.perform(get("/api/agents/counted_versions/versions/1.0.0/download"))
                .andExpect(status().isOk());
        rawMvc.perform(get("/api/agents/counted_versions/versions/1.1.0/download"))
                .andExpect(status().isOk());
        assertEquals(4, agentRepository.findById("counted_versions").orElseThrow().getDownloadCount());

        Map<String, Object> display = new LinkedHashMap<>(next);
        display.remove("id");
        display.put("agentName", "Display changed");
        display.put("downloadCount", 1000);
        mockMvc.perform(put("/api/agents/counted_versions").contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsBytes(display))).andExpect(status().isOk())
                .andExpect(jsonPath("$.downloadCount").value(4));
        rawMvc.perform(get("/api/agents/counted_versions"))
                .andExpect(jsonPath("$.downloadCount").value(4));
        rawMvc.perform(get("/api/agents").param("sort", "popular"))
                .andExpect(jsonPath("$[0].downloadCount").value(4));
    }

    @Test
    void missingAgentVersionOrFileAndHeadRequestNeverIncreaseCount() throws Exception {
        createAgent("count_failures", packageFile("file.zip", zipBytes()));
        rawMvc.perform(get("/api/agents/not_registered/download")).andExpect(status().isNotFound());
        rawMvc.perform(get("/api/agents/count_failures/versions/9.0.0/download"))
                .andExpect(status().isNotFound());
        rawMvc.perform(head("/api/agents/count_failures/download")).andExpect(status().isUnauthorized());
        assertEquals(0, agentRepository.findById("count_failures").orElseThrow().getDownloadCount());
        String key = agentRepository.findById("count_failures").orElseThrow().getPackageStorageKey();
        Files.delete(STORAGE.resolve(key));
        rawMvc.perform(get("/api/agents/count_failures/download")).andExpect(status().isNotFound());
        assertEquals(0, agentRepository.findById("count_failures").orElseThrow().getDownloadCount());
    }

    @Test
    void actualRangeResponseIsPartialAndNotCountedAsFullDownload() throws Exception {
        createAgent("range_download", packageFile("file.zip", zipBytes()));
        rawMvc.perform(get("/api/agents/range_download/download").header("Range", "bytes=0-0"))
                .andExpect(status().isPartialContent());
        assertEquals(0, agentRepository.findById("range_download").orElseThrow().getDownloadCount());
        rawMvc.perform(get("/api/agents/range_download/download")).andExpect(status().isOk());
        assertEquals(1, agentRepository.findById("range_download").orElseThrow().getDownloadCount());
    }

    @Test
    void concurrentDownloadsUseAtomicDatabaseIncrement() throws Exception {
        createAgent("count_concurrent", packageFile("file.zip", zipBytes()));
        int requests = 12;
        var pool = java.util.concurrent.Executors.newFixedThreadPool(6);
        try {
            var futures = new java.util.ArrayList<java.util.concurrent.Future<Integer>>();
            for (int i = 0; i < requests; i++) {
                futures.add(pool.submit(() -> rawMvc.perform(get("/api/agents/count_concurrent/download"))
                        .andReturn().getResponse().getStatus()));
            }
            for (var future : futures) assertEquals(200, future.get(15, java.util.concurrent.TimeUnit.SECONDS));
            assertEquals(requests, agentRepository.findById("count_concurrent").orElseThrow().getDownloadCount());
        } finally {
            pool.shutdownNow();
        }
    }

    @Test
    void resourceReadErrorDoesNotIncreaseDownloadCount() throws Exception {
        createAgent("count_read_error", packageFile("file.zip", zipBytes()));
        String key = agentRepository.findById("count_read_error").orElseThrow().getPackageStorageKey();
        org.springframework.core.io.Resource broken = new org.springframework.core.io.AbstractResource() {
            @Override public String getDescription() { return "test-only broken resource"; }
            @Override public java.io.InputStream getInputStream() throws IOException {
                throw new IOException("test-only read failure");
            }
        };
        try {
            doReturn(broken).when(fileStorage).load(key);
            try {
                int status = rawMvc.perform(get("/api/agents/count_read_error/download"))
                        .andReturn().getResponse().getStatus();
                assertNotEquals(200, status);
            } catch (Exception expected) {
                assertTrue(expected.getMessage() != null);
            }
            assertEquals(0, agentRepository.findById("count_read_error").orElseThrow().getDownloadCount());
        } finally {
            reset(fileStorage);
        }
    }

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void downloadCountDatabaseFailureIsLoggedAfterSuccessfulBody(CapturedOutput output) throws Exception {
        createAgent("count_db_error", packageFile("file.zip", zipBytes()));
        jdbc.execute("alter table agents add constraint reject_download_increment check (download_count = 0)");
        try {
            rawMvc.perform(get("/api/agents/count_db_error/download"))
                    .andExpect(status().isOk());
            assertEquals(0, agentRepository.findById("count_db_error").orElseThrow().getDownloadCount());
            assertTrue(output.getAll().contains("Agent 다운로드 통계 갱신에 실패했습니다."));
        } finally {
            jdbc.execute("alter table agents drop constraint reject_download_increment");
        }
    }

    @Test
    void rejectsDuplicateIdWithoutStoringSecondFile() throws Exception {
        createAgent("duplicate_agent", packageFile("first.zip", zipBytes()));
        long filesBefore = fileCount();
        mockMvc.perform(register("duplicate_agent", packageFile("second.zip", zipBytes())))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.status").value(409));
        assertEquals(filesBefore, fileCount());
    }

    @Test
    void rejectsMissingEmptyInvalidAndOversizedFile() throws Exception {
        mockMvc.perform(multipart("/api/agents").file(agentPart(validCreateRequest("missing_file"))))
                .andExpect(status().isBadRequest());
        mockMvc.perform(register("empty_file", packageFile("empty.zip", new byte[0])))
                .andExpect(status().isBadRequest());
        mockMvc.perform(register("wrong_extension", packageFile("agent.txt", zipBytes())))
                .andExpect(status().isBadRequest());
        mockMvc.perform(register("bad_archive", packageFile("agent.zip", new byte[]{1, 2, 3})))
                .andExpect(status().isBadRequest());
        mockMvc.perform(register("large_file", packageFile("large.zip", new byte[50 * 1024 * 1024 + 1])))
                .andExpect(status().isPayloadTooLarge())
                .andExpect(jsonPath("$.status").value(413));
        assertEquals(0, fileCount());
    }

    @Test
    void returns404ForMissingAgentAndMissingStoredFile() throws Exception {
        mockMvc.perform(get("/api/agents/unknown/download")).andExpect(status().isNotFound());
        createAgent("missing_disk_file", packageFile("agent.zip", zipBytes()));
        String key = agentRepository.findById("missing_disk_file").orElseThrow().getPackageStorageKey();
        Files.delete(STORAGE.resolve(key));
        mockMvc.perform(get("/api/agents/missing_disk_file/download"))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.status").value(404));
    }

    @Test
    void deletesAgentAndStoredFile() throws Exception {
        createAgent("delete_agent", packageFile("agent.zip", zipBytes()));
        String key = agentRepository.findById("delete_agent").orElseThrow().getPackageStorageKey();
        mockMvc.perform(delete("/api/agents/delete_agent")).andExpect(status().isNoContent());
        assertFalse(agentRepository.existsById("delete_agent"));
        assertFalse(Files.exists(STORAGE.resolve(key)));
    }

    @Test
    void keepsListSearchDetailUpdateAndMcpList() throws Exception {
        createAgent("analysis_agent", packageFile("one.zip", zipBytes()));
        Map<String, Object> second = validCreateRequest("mcp_agent");
        second.put("agentName", "Code reviewer");
        second.put("mcpSupport", true);
        mockMvc.perform(multipart("/api/agents").file(agentPart(second))
                        .file(packageFile("two.zip", zipBytes())))
                .andExpect(status().isCreated());
        mockMvc.perform(get("/api/agents"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$[0].prompt").doesNotExist());
        mockMvc.perform(get("/api/agents").param("keyword", "analysis"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1));
        mockMvc.perform(get("/api/agents/analysis_agent"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.inputSchema.properties.text.type").value("string"));
        Map<String, Object> update = validCreateRequest("unused");
        update.remove("id");
        update.put("agentName", "Updated Agent");
        mockMvc.perform(put("/api/agents/analysis_agent")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsBytes(update)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.id").value("analysis_agent"))
                .andExpect(jsonPath("$.version").value("1.0.0"))
                .andExpect(jsonPath("$.agentName").value("Updated Agent"));
        mockMvc.perform(get("/api/mcp/agents"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value("mcp_agent"));
    }

    @Test
    void rejectsInvalidIdAndVersionBeforeSavingFile() throws Exception {
        mockMvc.perform(register("Invalid ID", packageFile("agent.zip", zipBytes())))
                .andExpect(status().isBadRequest());
        Map<String, Object> request = validCreateRequest("invalid_version");
        request.put("version", "v1");
        mockMvc.perform(multipart("/api/agents").file(agentPart(request))
                        .file(packageFile("agent.zip", zipBytes())))
                .andExpect(status().isBadRequest());
        assertEquals(0, fileCount());
    }

    @Test
    void acceptsTarGzAndSameOriginalFilenameWithoutCollision() throws Exception {
        byte[] tarGz = tarGzBytes();
        createAgent("tar_agent", packageFile("package.tar.gz", tarGz));
        createAgent("another_tar_agent", packageFile("package.tar.gz", tarGz));
        Agent first = agentRepository.findById("tar_agent").orElseThrow();
        Agent second = agentRepository.findById("another_tar_agent").orElseThrow();
        assertFalse(first.getPackageStorageKey().equals(second.getPackageStorageKey()));
        assertArrayEquals(tarGz, mockMvc.perform(get("/api/agents/tar_agent/download"))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Type", "application/gzip"))
                .andReturn().getResponse().getContentAsByteArray());
    }

    @Test
    void rejectsPathLikeOriginalFilenameAndLegacyRowWithoutFileMetadata() throws Exception {
        mockMvc.perform(register("path_agent", packageFile("../package.zip", zipBytes())))
                .andExpect(status().isBadRequest());
        createAgent("legacy_agent", packageFile("package.zip", zipBytes()));
        Agent legacy = agentRepository.findById("legacy_agent").orElseThrow();
        legacy.setPackageStorageKey(null);
        legacy.setPackageFileName(null);
        legacy.setPackageFileSize(null);
        agentRepository.saveAndFlush(legacy);
        mockMvc.perform(get("/api/agents/legacy_agent/download"))
                .andExpect(status().isNotFound());
    }

    @Test
    void removesStoredFileWhenDatabaseWriteFails() throws Exception {
        Map<String, Object> request = validCreateRequest("db_failure");
        request.put("requiredModel", "x".repeat(201)); // DB 컬럼 길이 초과
        mockMvc.perform(multipart("/api/agents").file(agentPart(request))
                        .file(packageFile("package.zip", zipBytes())))
                .andExpect(status().isInternalServerError());
        assertFalse(agentRepository.existsById("db_failure"));
        assertEquals(0, fileCount());
    }

    @Test
    void updatesGeneralInformationWhenVersionIsUnchanged() throws Exception {
        byte[] originalFile = zipBytes();
        createAgent("same_version", packageFile("original.zip", originalFile));
        String key = agentRepository.findById("same_version").orElseThrow().getPackageStorageKey();

        Map<String, Object> update = validCreateRequest("unused");
        update.remove("id");
        update.put("agentName", "Updated name");
        update.put("description", "Updated description");

        mockMvc.perform(put("/api/agents/same_version")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsBytes(update)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value("1.0.0"))
                .andExpect(jsonPath("$.agentName").value("Updated name"))
                .andExpect(jsonPath("$.inputSchema.properties.text.type").value("string"))
                .andExpect(jsonPath("$.mcpSupport").value(false));

        Agent saved = agentRepository.findById("same_version").orElseThrow();
        assertEquals("1.0.0", saved.getVersion());
        assertEquals("Analyze the input text", saved.getPrompt());
        assertEquals(key, saved.getPackageStorageKey());
        assertArrayEquals(originalFile, Files.readAllBytes(STORAGE.resolve(key)));
    }

    @Test
    void rejectsVersionChangeWithoutChangingDatabaseOrUploadedFile() throws Exception {
        byte[] originalFile = zipBytes();
        createAgent("version_guard", packageFile("original.zip", originalFile));
        Agent before = agentRepository.findById("version_guard").orElseThrow();
        String key = before.getPackageStorageKey();
        long size = before.getPackageFileSize();

        Map<String, Object> update = validCreateRequest("unused");
        update.remove("id");
        update.put("version", "2.0.0");
        update.put("agentName", "Should not be saved");
        update.put("prompt", "Should not be saved");
        update.put("mcpSupport", true);

        mockMvc.perform(put("/api/agents/version_guard")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsBytes(update)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.status").value(409))
                .andExpect(jsonPath("$.message").value(
                        "Agent 버전은 일반 수정 API에서 변경할 수 없습니다. 새 버전 배포 기능을 이용해야 합니다."))
                .andExpect(jsonPath("$.path").value("/api/agents/version_guard"));

        Agent after = agentRepository.findById("version_guard").orElseThrow();
        assertEquals("1.0.0", after.getVersion());
        assertEquals("Analysis Agent", after.getAgentName());
        assertEquals("Analyze the input text", after.getPrompt());
        assertFalse(after.isMcpSupport());
        assertEquals(key, after.getPackageStorageKey());
        assertEquals("original.zip", after.getPackageFileName());
        assertEquals(size, after.getPackageFileSize());
        assertArrayEquals(originalFile, Files.readAllBytes(STORAGE.resolve(key)));
        assertArrayEquals(originalFile, mockMvc.perform(get("/api/agents/version_guard/download"))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsByteArray());
    }

    @Test
    void migratesLegacyAgentWithoutChangingMetadataOrFileAndIsIdempotent() throws Exception {
        byte[] original = zipBytes();
        createAgent("legacy_ownership", packageFile("legacy.zip", original));
        createAgent("already_owned", packageFile("owned.zip", zipBytes()));
        Agent before = agentRepository.findById("legacy_ownership").orElseThrow();
        String key = before.getPackageStorageKey();
        String name = before.getAgentName();
        String version = before.getVersion();
        jdbc.update("update agents set owner_id = null, author = ? where id = ?",
                "old-author", "legacy_ownership");

        assertEquals(1, migration.migrate());
        Agent after = agentRepository.findById("legacy_ownership").orElseThrow();
        assertEquals(AuthProvider.SYSTEM, after.getOwner().getProvider());
        assertEquals(UserRole.ADMIN, after.getOwner().getRole());
        assertEquals(name, after.getAgentName());
        assertEquals(version, after.getVersion());
        assertEquals(key, after.getPackageStorageKey());
        assertArrayEquals(original, Files.readAllBytes(STORAGE.resolve(key)));
        mockMvc.perform(get("/api/agents/legacy_ownership"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.author").value("SYSTEM_ADMIN"));
        long systemCount = users.findAll().stream()
                .filter(user -> user.getProvider() == AuthProvider.SYSTEM).count();
        assertEquals(1, systemCount);
        assertEquals(0, migration.migrate());
        assertEquals(systemCount, users.findAll().stream()
                .filter(user -> user.getProvider() == AuthProvider.SYSTEM).count());
        assertEquals(owner.getId(), agentRepository.findById("already_owned").orElseThrow()
                .getOwner().getId());
    }

    @Test
    void registrationUsesSessionUserAndIgnoresSpoofedOwner() throws Exception {
        Map<String, Object> request = validCreateRequest("owner_spoof");
        request.put("ownerId", 999999L);
        request.put("author", "attacker");
        MockMultipartFile file = packageFile("owner.zip", zipBytes());
        mockMvc.perform(multipart("/api/agents").file(agentPart(request)).file(file))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.author").value("agent-fixture"));
        Agent stored = agentRepository.findById("owner_spoof").orElseThrow();
        assertEquals(owner.getId(), stored.getOwner().getId());
        assertTrue(Files.exists(STORAGE.resolve(stored.getPackageStorageKey())));
    }

    @Test
    void anonymousWritesAndMyListAreUnauthorizedButPublicReadsAndDownloadWork() throws Exception {
        createAgent("public_read", packageFile("public.zip", zipBytes()));
        rawMvc.perform(multipart("/api/agents").with(csrf())
                        .file(agentPart(validCreateRequest("anonymous"))).file(packageFile("a.zip", zipBytes())))
                .andExpect(status().isUnauthorized());
        rawMvc.perform(put("/api/agents/public_read").with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsBytes(validUpdateRequest())))
                .andExpect(status().isUnauthorized());
        rawMvc.perform(delete("/api/agents/public_read").with(csrf()))
                .andExpect(status().isUnauthorized());
        rawMvc.perform(get("/api/users/me/agents")).andExpect(status().isUnauthorized());
        rawMvc.perform(get("/api/agents")).andExpect(status().isOk());
        rawMvc.perform(get("/api/agents").param("keyword", "Analysis")).andExpect(status().isOk());
        rawMvc.perform(get("/api/agents/public_read")).andExpect(status().isOk());
        rawMvc.perform(get("/api/agents/public_read/download")).andExpect(status().isOk());
        rawMvc.perform(get("/api/mcp/agents")).andExpect(status().isOk());
        assertTrue(agentRepository.existsById("public_read"));
    }

    @Test
    void ownerCanUpdateButOtherUserCannotChangeMetadataOrOwner() throws Exception {
        createAgent("protected_agent", packageFile("protected.zip", zipBytes()));
        User stranger = createLocal("stranger-update@example.com", "stranger");
        Map<String, Object> update = validUpdateRequest();
        update.put("agentName", "forbidden-change");
        update.put("ownerId", stranger.getId());
        mvcAs(stranger).perform(put("/api/agents/protected_agent")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsBytes(update)))
                .andExpect(status().isForbidden());
        Agent unchanged = agentRepository.findById("protected_agent").orElseThrow();
        assertEquals("Analysis Agent", unchanged.getAgentName());
        assertEquals(owner.getId(), unchanged.getOwner().getId());
        mockMvc.perform(put("/api/agents/protected_agent")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsBytes(update)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.agentName").value("forbidden-change"));
        assertEquals(owner.getId(), agentRepository.findById("protected_agent").orElseThrow()
                .getOwner().getId());
    }

    @Test
    void adminCanUpdateAndDeleteAnotherOwnersAgent() throws Exception {
        createAgent("admin_target", packageFile("admin.zip", zipBytes()));
        User admin = createLocal("admin@example.com", "admin");
        admin.changeRole(UserRole.ADMIN);
        users.saveAndFlush(admin);
        Map<String, Object> update = validUpdateRequest();
        update.put("agentName", "Admin updated");
        mvcAs(admin).perform(put("/api/agents/admin_target")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsBytes(update)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.agentName").value("Admin updated"));
        Agent beforeDelete = agentRepository.findById("admin_target").orElseThrow();
        assertEquals(owner.getId(), beforeDelete.getOwner().getId());
        String key = beforeDelete.getPackageStorageKey();
        mvcAs(admin).perform(delete("/api/agents/admin_target")).andExpect(status().isNoContent());
        assertFalse(agentRepository.existsById("admin_target"));
        assertFalse(Files.exists(STORAGE.resolve(key)));
    }

    @Test
    void strangerCannotDeleteFileButOwnerCan() throws Exception {
        createAgent("delete_protected", packageFile("protected.zip", zipBytes()));
        Agent stored = agentRepository.findById("delete_protected").orElseThrow();
        String key = stored.getPackageStorageKey();
        User stranger = createLocal("stranger-delete@example.com", "stranger");
        mvcAs(stranger).perform(delete("/api/agents/delete_protected"))
                .andExpect(status().isForbidden());
        assertTrue(agentRepository.existsById("delete_protected"));
        assertTrue(Files.exists(STORAGE.resolve(key)));
        mockMvc.perform(delete("/api/agents/delete_protected")).andExpect(status().isNoContent());
        assertFalse(Files.exists(STORAGE.resolve(key)));
    }

    @Test
    void myAgentsShowsOnlyOwnAgentsAndTracksLatestNickname() throws Exception {
        mockMvc.perform(get("/api/users/me/agents")).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(0));
        createAgent("mine", packageFile("mine.zip", zipBytes()));
        User stranger = createLocal("stranger-list@example.com", "Other");
        mvcAs(stranger).perform(register("theirs", packageFile("theirs.zip", zipBytes())))
                .andExpect(status().isCreated());
        mockMvc.perform(get("/api/users/me/agents")).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].id").value("mine"))
                .andExpect(jsonPath("$[0].author").value("agent-fixture"));
        owner.changeNickname("renamed-owner");
        users.saveAndFlush(owner);
        rawMvc.perform(get("/api/agents/mine")).andExpect(status().isOk())
                .andExpect(jsonPath("$.author").value("renamed-owner"));
        mockMvc.perform(get("/api/users/me/agents")).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].author").value("renamed-owner"));
    }

    @Test
    void googleUserOwnsAgentAndCanModifyIt() throws Exception {
        User google = users.saveAndFlush(User.google("agent-google@example.com", "agent-google-sub", "Google Owner"));
        mvcAs(google).perform(register("google_owned", packageFile("google.zip", zipBytes())))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.author").value("Google Owner"));
        assertEquals(google.getId(), agentRepository.findById("google_owned").orElseThrow()
                .getOwner().getId());
        mvcAs(google).perform(put("/api/agents/google_owned")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsBytes(validUpdateRequest())))
                .andExpect(status().isOk());
        mvcAs(google).perform(delete("/api/agents/google_owned"))
                .andExpect(status().isNoContent());
    }

    @Test
    void incompleteMigrationBlocksWriteWithoutChangingFile() throws Exception {
        createAgent("unassigned", packageFile("unassigned.zip", zipBytes()));
        Agent old = agentRepository.findById("unassigned").orElseThrow();
        String key = old.getPackageStorageKey();
        jdbc.update("update agents set owner_id = null where id = ?", "unassigned");
        mockMvc.perform(put("/api/agents/unassigned")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsBytes(validUpdateRequest())))
                .andExpect(status().isServiceUnavailable());
        mockMvc.perform(delete("/api/agents/unassigned"))
                .andExpect(status().isServiceUnavailable());
        assertTrue(Files.exists(STORAGE.resolve(key)));
        assertEquals("Analysis Agent", agentRepository.findById("unassigned").orElseThrow().getAgentName());
    }

    @Test
    void systemAdminCannotLoginThroughLocalOrGoogle() throws Exception {
        User system = users.findByEmail(User.SYSTEM_ADMIN_EMAIL).orElseThrow();
        assertEquals(AuthProvider.SYSTEM, system.getProvider());
        assertEquals(UserRole.ADMIN, system.getRole());
        assertNull(system.getPasswordHash());
        assertNull(system.getGoogleId());
        rawMvc.perform(post("/api/auth/login").with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsBytes(Map.of(
                                "email", User.SYSTEM_ADMIN_EMAIL, "password", "guessed-password"))))
                .andExpect(status().isUnauthorized());
        OidcIdToken googleIdentity = new OidcIdToken("mock-token", Instant.now(),
                Instant.now().plusSeconds(3600), Map.of(
                "sub", "attempted-system-sub",
                "email", User.SYSTEM_ADMIN_EMAIL,
                "email_verified", true,
                "name", "Fake"));
        GoogleOAuthException exception = assertThrows(GoogleOAuthException.class,
                () -> googleAccounts.resolve(googleIdentity));
        assertEquals(GoogleOAuthException.Code.ACCOUNT_CONFLICT, exception.getCode());
        assertThrows(IllegalArgumentException.class, () -> User.local(
                User.SYSTEM_ADMIN_EMAIL, passwords.encode("test-password-123"), "Fake"));
    }

    @Test
    void localLoginSessionCanRegisterAgent() throws Exception {
        MvcResult login = rawMvc.perform(post("/api/auth/login").with(csrf())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsBytes(Map.of(
                                "email", owner.getEmail(), "password", "test-password-123"))))
                .andExpect(status().isOk()).andReturn();
        MockHttpSession session = (MockHttpSession) login.getRequest().getSession(false);
        rawMvc.perform(register("local_session_agent", packageFile("local.zip", zipBytes()))
                        .session(session).with(csrf()))
                .andExpect(status().isCreated());
        assertEquals(owner.getId(), agentRepository.findById("local_session_agent").orElseThrow()
                .getOwner().getId());
    }

    @Test
    void googleLoginSessionCanRegisterAgent() throws Exception {
        MockHttpSession session = new MockHttpSession();
        MockHttpServletRequest callback = new MockHttpServletRequest("GET", "/login/oauth2/code/google");
        callback.setSession(session);
        OidcIdToken identity = new OidcIdToken("mock-token", Instant.now(),
                Instant.now().plusSeconds(3600), Map.of(
                "sub", "agent-session-google-sub",
                "email", "agent-session-google@example.com",
                "email_verified", true,
                "name", "Google Session"));
        DefaultOidcUser principal = new DefaultOidcUser(
                List.of(new SimpleGrantedAuthority("OIDC_USER")), identity);
        googleSuccess.onAuthenticationSuccess(callback, new MockHttpServletResponse(),
                new OAuth2AuthenticationToken(principal, principal.getAuthorities(), "google"));
        rawMvc.perform(register("google_session_agent", packageFile("google.zip", zipBytes()))
                        .session(session).with(csrf()))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.author").value("Google Session"));
        assertEquals("agent-session-google-sub", agentRepository.findById("google_session_agent")
                .orElseThrow().getOwner().getGoogleId());
    }

    @Test
    void ownerForeignKeyPreventsDeletingUserWithAgents() throws Exception {
        createAgent("foreign_key_guard", packageFile("guard.zip", zipBytes()));
        assertThrows(DataIntegrityViolationException.class, () -> {
            users.deleteById(owner.getId());
            users.flush();
        });
        assertTrue(agentRepository.existsById("foreign_key_guard"));
        assertTrue(users.existsById(owner.getId()));
    }

    @Test
    void migrationFailureRollsBackSystemCreationAndKeepsLegacyAgent() {
        User system = users.findByEmail(User.SYSTEM_ADMIN_EMAIL).orElseThrow();
        users.deleteById(system.getId());
        Agent legacy = legacyAgent("rollback_legacy");
        agentRepository.saveAndFlush(legacy);
        jdbc.execute("alter table agents add constraint chk_owner_migration_failure check (owner_id is null)");
        try {
            assertThrows(DataIntegrityViolationException.class, migration::migrateOnStartup);
            assertTrue(users.findByEmail(User.SYSTEM_ADMIN_EMAIL).isEmpty());
            Agent unchanged = agentRepository.findById("rollback_legacy").orElseThrow();
            assertNull(unchanged.getOwner());
            assertEquals("Legacy Agent", unchanged.getAgentName());
        } finally {
            jdbc.execute("alter table agents drop constraint chk_owner_migration_failure");
        }
    }

    @Test
    void simultaneousMigrationsCreateOneSystemAccountAndPreserveExistingOwner() throws Exception {
        users.deleteById(users.findByEmail(User.SYSTEM_ADMIN_EMAIL).orElseThrow().getId());
        agentRepository.saveAndFlush(legacyAgent("concurrent_legacy"));
        Agent owned = legacyAgent("concurrent_owned");
        owned.assignOwner(owner);
        agentRepository.saveAndFlush(owned);
        java.util.concurrent.CountDownLatch ready = new java.util.concurrent.CountDownLatch(2);
        java.util.concurrent.CountDownLatch start = new java.util.concurrent.CountDownLatch(1);
        try (var executor = java.util.concurrent.Executors.newFixedThreadPool(2)) {
            var futures = new java.util.ArrayList<java.util.concurrent.Future<Integer>>();
            for (int i = 0; i < 2; i++) {
                futures.add(executor.submit(() -> {
                    ready.countDown();
                    start.await();
                    return migration.migrate();
                }));
            }
            assertTrue(ready.await(5, java.util.concurrent.TimeUnit.SECONDS));
            start.countDown();
            int moved = 0;
            for (var future : futures) moved += future.get(10, java.util.concurrent.TimeUnit.SECONDS);
            assertEquals(1, moved);
        }
        assertEquals(1, users.findAll().stream()
                .filter(user -> user.getProvider() == AuthProvider.SYSTEM).count());
        assertEquals(AuthProvider.SYSTEM, agentRepository.findById("concurrent_legacy")
                .orElseThrow().getOwner().getProvider());
        assertEquals(owner.getId(), agentRepository.findById("concurrent_owned")
                .orElseThrow().getOwner().getId());
    }

    @Test
    void systemHashCannotEnableLocalLoginAndClientCannotChooseSystemIdentity() throws Exception {
        User system = users.findByEmail(User.SYSTEM_ADMIN_EMAIL).orElseThrow();
        jdbc.update("update users set password_hash = ? where id = ?",
                passwords.encode("guessed-password"), system.getId());
        try {
            rawMvc.perform(post("/api/auth/login").with(csrf())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(objectMapper.writeValueAsBytes(Map.of(
                                    "email", User.SYSTEM_ADMIN_EMAIL, "password", "guessed-password"))))
                    .andExpect(status().isUnauthorized());
        } finally {
            jdbc.update("update users set password_hash = null where id = ?", system.getId());
        }
        rawMvc.perform(get("/api/auth/me").param("userId", system.getId().toString()))
                .andExpect(status().isUnauthorized());
        rawMvc.perform(get("/api/users/me/agents").param("userId", system.getId().toString()))
                .andExpect(status().isUnauthorized());
        var forged = UsernamePasswordAuthenticationToken.authenticated(system.getId(), null,
                List.of(new SimpleGrantedAuthority("ROLE_ADMIN")));
        rawMvc.perform(get("/api/auth/me").with(authentication(forged)))
                .andExpect(status().isUnauthorized());
        rawMvc.perform(get("/api/users/me/agents").with(authentication(forged)))
                .andExpect(status().isForbidden());
    }

    @Test
    void visibilityDefaultsToPublicAndOnlyAdminCanChangeItWithoutTouchingPackageOrOwner() throws Exception {
        createAgent("visibility_target", packageFile("original.zip", zipBytes()));
        Agent before = agentRepository.findById("visibility_target").orElseThrow();
        String key = before.getPackageStorageKey();
        assertEquals(com.agentmarket.backend.entity.AgentVisibility.PUBLIC, before.getVisibility());
        mockMvc.perform(patch("/api/admin/agents/visibility_target/visibility")
                .contentType(MediaType.APPLICATION_JSON).content("{\"visibility\":\"PRIVATE\"}"))
                .andExpect(status().isForbidden());
        rawMvc.perform(patch("/api/admin/agents/visibility_target/visibility").with(csrf())
                .contentType(MediaType.APPLICATION_JSON).content("{\"visibility\":\"PRIVATE\"}"))
                .andExpect(status().isUnauthorized());
        User admin = adminForStageNine();
        mvcAs(admin).perform(patch("/api/admin/agents/visibility_target/visibility")
                .contentType(MediaType.APPLICATION_JSON).content("{\"visibility\":\"PRIVATE\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.visibility").value("PRIVATE"));
        Agent privateAgent = agentRepository.findById("visibility_target").orElseThrow();
        assertEquals(owner.getId(), privateAgent.getOwner().getId());
        assertEquals("1.0.0", privateAgent.getVersion());
        assertEquals(key, privateAgent.getPackageStorageKey());
        assertEquals(0, privateAgent.getDownloadCount());
        assertArrayEquals(zipBytes(), Files.readAllBytes(STORAGE.resolve(key)));
        mvcAs(admin).perform(patch("/api/admin/agents/visibility_target/visibility")
                .contentType(MediaType.APPLICATION_JSON).content("{\"visibility\":\"PUBLIC\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.visibility").value("PUBLIC"));
        mvcAs(admin).perform(patch("/api/admin/agents/visibility_target/visibility")
                .contentType(MediaType.APPLICATION_JSON).content("{\"visibility\":\"HIDDEN\"}"))
                .andExpect(status().isBadRequest());
        mvcAs(admin).perform(patch("/api/admin/agents/missing/visibility")
                .contentType(MediaType.APPLICATION_JSON).content("{\"visibility\":\"PRIVATE\"}"))
                .andExpect(status().isNotFound());
    }

    @Test
    void privateListingsAndSearchFiltersRespectViewerAndMyAgents() throws Exception {
        createConfiguredAgent("private_search", "Secret", "needle", "GPT", true, true);
        createConfiguredAgent("public_search", "Public", "needle", "GPT", true, true);
        User admin = adminForStageNine();
        makePrivate(admin, "private_search");
        User stranger = createLocal("stage9-stranger@example.com", "stranger");
        for (String query : List.of("", "?keyword=needle", "?requiredModel=GPT", "?mcpSupport=true",
                "?browserSupport=true", "?sort=popular", "?sort=latest", "?sort=name",
                "?keyword=needle&requiredModel=GPT&mcpSupport=true&browserSupport=true&sort=popular")) {
            rawMvc.perform(get("/api/agents" + query)).andExpect(status().isOk())
                    .andExpect(jsonPath("$[?(@.id=='private_search')]").isEmpty());
            mvcAs(stranger).perform(get("/api/agents" + query)).andExpect(status().isOk())
                    .andExpect(jsonPath("$[?(@.id=='private_search')]").isEmpty());
            mockMvc.perform(get("/api/agents" + query)).andExpect(status().isOk())
                    .andExpect(jsonPath("$[?(@.id=='private_search')].visibility").value("PRIVATE"));
            mvcAs(admin).perform(get("/api/agents" + query)).andExpect(status().isOk())
                    .andExpect(jsonPath("$[?(@.id=='private_search')].visibility").value("PRIVATE"));
        }
        rawMvc.perform(get("/api/mcp/agents"))
                .andExpect(jsonPath("$[?(@.id=='private_search')]").isEmpty());
        mockMvc.perform(get("/api/mcp/agents"))
                .andExpect(jsonPath("$[?(@.id=='private_search')].visibility").value("PRIVATE"));
        mockMvc.perform(get("/api/users/me/agents"))
                .andExpect(jsonPath("$[?(@.id=='private_search')].visibility").value("PRIVATE"));
        mvcAs(stranger).perform(get("/api/users/me/agents"))
                .andExpect(jsonPath("$[?(@.id=='private_search')]").isEmpty());
    }

    @Test
    void privateDetailVersionsAndDownloadsHideAllArchivedPackagesAndDoNotCountDenials() throws Exception {
        byte[] original = zipBytes("old");
        createAgent("private_history", packageFile("old.zip", original));
        String oldKey = agentRepository.findById("private_history").orElseThrow().getPackageStorageKey();
        Map<String, Object> next = validCreateRequest("private_history");
        next.put("version", "1.1.0");
        mockMvc.perform(release("private_history", next, packageFile("new.zip", zipBytes("new"))))
                .andExpect(status().isCreated());
        User admin = adminForStageNine();
        makePrivate(admin, "private_history");
        User stranger = createLocal("stage9-download@example.com", "stranger");
        for (String path : List.of("/api/agents/private_history", "/api/agents/private_history/versions",
                "/api/agents/private_history/versions/1.0.0",
                "/api/agents/private_history/versions/1.1.0",
                "/api/agents/private_history/download",
                "/api/agents/private_history/versions/1.0.0/download")) {
            rawMvc.perform(get(path)).andExpect(status().isNotFound());
            mvcAs(stranger).perform(get(path)).andExpect(status().isNotFound());
            mockMvc.perform(get(path)).andExpect(status().isOk());
            mvcAs(admin).perform(get(path)).andExpect(status().isOk());
        }
        assertEquals(0, agentRepository.findById("private_history").orElseThrow().getDownloadCount());
        var ownerAuth = UsernamePasswordAuthenticationToken.authenticated(owner.getId(), null,
                List.of(new SimpleGrantedAuthority("ROLE_USER")));
        var adminAuth = UsernamePasswordAuthenticationToken.authenticated(admin.getId(), null,
                List.of(new SimpleGrantedAuthority("ROLE_ADMIN")));
        rawMvc.perform(get("/api/agents/private_history/download").with(authentication(ownerAuth)))
                .andExpect(status().isOk());
        rawMvc.perform(get("/api/agents/private_history/versions/1.0.0/download")
                .with(authentication(adminAuth))).andExpect(status().isOk());
        assertEquals(2, agentRepository.findById("private_history").orElseThrow().getDownloadCount());
        assertArrayEquals(original, Files.readAllBytes(STORAGE.resolve(oldKey)));
        assertEquals(1, versionRepository.findByAgentId("private_history").size());
        makePublic(admin, "private_history");
        rawMvc.perform(get("/api/agents/private_history/versions/1.0.0/download"))
                .andExpect(status().isOk());
        assertEquals(3, agentRepository.findById("private_history").orElseThrow().getDownloadCount());
    }

    @Test
    void clientVisibilityFieldsCannotChangeVisibilityOnCreatePutOrRelease() throws Exception {
        Map<String, Object> request = validCreateRequest("visibility_spoof");
        request.put("visibility", "PRIVATE");
        mockMvc.perform(multipart("/api/agents").file(agentPart(request))
                .file(packageFile("first.zip", zipBytes()))).andExpect(status().isCreated())
                .andExpect(jsonPath("$.visibility").value("PUBLIC"));
        User admin = adminForStageNine();
        makePrivate(admin, "visibility_spoof");
        Map<String, Object> update = validUpdateRequest();
        update.put("visibility", "PUBLIC");
        mockMvc.perform(put("/api/agents/visibility_spoof").contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsBytes(update))).andExpect(status().isOk())
                .andExpect(jsonPath("$.visibility").value("PRIVATE"));
        Map<String, Object> next = validCreateRequest("visibility_spoof");
        next.put("version", "1.1.0");
        next.put("visibility", "PUBLIC");
        mockMvc.perform(release("visibility_spoof", next, packageFile("second.zip", zipBytes("second"))))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.visibility").value("PRIVATE"));
        assertEquals(com.agentmarket.backend.entity.AgentVisibility.PRIVATE,
                agentRepository.findById("visibility_spoof").orElseThrow().getVisibility());
    }

    @Test
    void reportsRequireAuthenticationVisibilityAndValidReason() throws Exception {
        createAgent("report_target", packageFile("agent.zip", zipBytes()));
        rawMvc.perform(post("/api/agents/report_target/reports").with(csrf())
                .contentType(MediaType.APPLICATION_JSON).content("{\"reason\":\"SPAM\"}"))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/agents/missing/reports").contentType(MediaType.APPLICATION_JSON)
                .content("{\"reason\":\"SPAM\"}")).andExpect(status().isNotFound());
        mockMvc.perform(post("/api/agents/report_target/reports").contentType(MediaType.APPLICATION_JSON)
                .content("{}")).andExpect(status().isBadRequest());
        mockMvc.perform(post("/api/agents/report_target/reports").contentType(MediaType.APPLICATION_JSON)
                .content("{\"reason\":\"BAD\"}")).andExpect(status().isBadRequest());
        mockMvc.perform(post("/api/agents/report_target/reports").contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsBytes(Map.of("reason", "OTHER", "description", "x".repeat(2001)))))
                .andExpect(status().isBadRequest());
        User admin = adminForStageNine();
        makePrivate(admin, "report_target");
        User stranger = createLocal("stage9-report@example.com", "stranger");
        mvcAs(stranger).perform(post("/api/agents/report_target/reports")
                .contentType(MediaType.APPLICATION_JSON).content("{\"reason\":\"SPAM\"}"))
                .andExpect(status().isNotFound());
        mockMvc.perform(post("/api/agents/report_target/reports").contentType(MediaType.APPLICATION_JSON)
                .content("{\"reason\":\"OTHER\",\"reporterId\":999999}"))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.reporterId").value(owner.getId()))
                .andExpect(jsonPath("$.status").value("PENDING"));
        assertEquals(com.agentmarket.backend.entity.AgentVisibility.PRIVATE,
                agentRepository.findById("report_target").orElseThrow().getVisibility());
    }

    @Test
    void adminCanReviewReportsAndProcessedReportsAllowNewReportWhileDeletionPreservesHistory() throws Exception {
        createAgent("reported_deletion", packageFile("agent.zip", zipBytes()));
        mockMvc.perform(post("/api/agents/reported_deletion/reports").contentType(MediaType.APPLICATION_JSON)
                .content("{\"reason\":\"SPAM\",\"description\":\"spam\"}"))
                .andExpect(status().isCreated());
        Long reportId = reportRepository.findAll().getFirst().getId();
        mockMvc.perform(post("/api/agents/reported_deletion/reports").contentType(MediaType.APPLICATION_JSON)
                .content("{\"reason\":\"OTHER\"}")).andExpect(status().isConflict());
        rawMvc.perform(get("/api/admin/agent-reports")).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/admin/agent-reports")).andExpect(status().isForbidden());
        User admin = adminForStageNine();
        mvcAs(admin).perform(get("/api/admin/agent-reports?status=PENDING"))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].id").value(reportId));
        mvcAs(admin).perform(get("/api/admin/agent-reports?status=INVALID"))
                .andExpect(status().isBadRequest());
        mvcAs(admin).perform(patch("/api/admin/agent-reports/" + reportId)
                .contentType(MediaType.APPLICATION_JSON).content("{\"status\":\"PENDING\"}"))
                .andExpect(status().isBadRequest());
        mvcAs(admin).perform(patch("/api/admin/agent-reports/" + reportId)
                .contentType(MediaType.APPLICATION_JSON).content("{\"status\":\"RESOLVED\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.status").value("RESOLVED"))
                .andExpect(jsonPath("$.reviewedBy").value(admin.getId()))
                .andExpect(jsonPath("$.reviewedAt").isNotEmpty());
        mvcAs(admin).perform(patch("/api/admin/agent-reports/" + reportId)
                .contentType(MediaType.APPLICATION_JSON).content("{\"status\":\"REJECTED\"}"))
                .andExpect(status().isConflict());
        mockMvc.perform(post("/api/agents/reported_deletion/reports").contentType(MediaType.APPLICATION_JSON)
                .content("{\"reason\":\"MALICIOUS_BEHAVIOR\"}"))
                .andExpect(status().isCreated());
        Long second = reportRepository.findAllByOrderByCreatedAtDescIdDesc().getFirst().getId();
        mvcAs(admin).perform(patch("/api/admin/agent-reports/" + second)
                .contentType(MediaType.APPLICATION_JSON).content("{\"status\":\"REJECTED\"}"))
                .andExpect(status().isOk());
        String key = agentRepository.findById("reported_deletion").orElseThrow().getPackageStorageKey();
        mockMvc.perform(delete("/api/agents/reported_deletion")).andExpect(status().isNoContent());
        assertFalse(Files.exists(STORAGE.resolve(key)));
        assertEquals(2, reportRepository.count());
        assertEquals("reported_deletion", reportRepository.findById(reportId).orElseThrow().getAgentId());
    }

    @Test
    void concurrentPendingReportsForSameAgentAndReporterCreateOnlyOneRow() throws Exception {
        createAgent("concurrent_report", packageFile("agent.zip", zipBytes()));
        var start = new java.util.concurrent.CountDownLatch(1);
        try (var executor = java.util.concurrent.Executors.newFixedThreadPool(2)) {
            var submit = (java.util.concurrent.Callable<String>) () -> {
                start.await();
                try {
                    reportService.create("concurrent_report",
                            new AgentReportCreateRequest(AgentReportReason.SPAM, null), owner.getId());
                    return "created";
                } catch (AgentReportConflictException exception) {
                    return "conflict";
                }
            };
            var first = executor.submit(submit);
            var second = executor.submit(submit);
            start.countDown();
            assertEquals(java.util.Set.of("created", "conflict"),
                    java.util.Set.of(first.get(), second.get()));
        }
        assertEquals(1, reportRepository.count());
    }

    @Test
    void forgedAdminAuthorityCannotChangeVisibilityOrReadReports() throws Exception {
        createAgent("role_guard", packageFile("agent.zip", zipBytes()));
        var forged = UsernamePasswordAuthenticationToken.authenticated(owner.getId(), null,
                List.of(new SimpleGrantedAuthority("ROLE_ADMIN")));
        rawMvc.perform(patch("/api/admin/agents/role_guard/visibility")
                .with(authentication(forged)).with(csrf()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"visibility\":\"PRIVATE\"}"))
                .andExpect(status().isForbidden());
        rawMvc.perform(get("/api/admin/agent-reports").with(authentication(forged)))
                .andExpect(status().isForbidden());
        assertEquals(com.agentmarket.backend.entity.AgentVisibility.PUBLIC,
                agentRepository.findById("role_guard").orElseThrow().getVisibility());
    }

    @Test
    void promotedLocalAdminCanLogInAndUseAdminApiWithoutPublicPromotionEndpoint() throws Exception {
        User admin = users.findByEmail("stage9-login-admin@example.com")
                .orElseGet(() -> createLocal("stage9-login-admin@example.com", "login-admin"));
        admin.changeRole(UserRole.ADMIN);
        users.saveAndFlush(admin);
        MvcResult login = rawMvc.perform(post("/api/auth/login").with(csrf())
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsBytes(Map.of("email", admin.getEmail(),
                        "password", "test-password-123"))))
                .andExpect(status().isOk()).andExpect(jsonPath("$.role").value("ADMIN")).andReturn();
        rawMvc.perform(get("/api/admin/agent-reports")
                .session((MockHttpSession) login.getRequest().getSession(false)))
                .andExpect(status().isOk());
    }

    @Test
    void twoAdminsReviewingOnePendingReportYieldOneSuccessAndOneConflict() throws Exception {
        createAgent("review_race", packageFile("agent.zip", zipBytes()));
        mockMvc.perform(post("/api/agents/review_race/reports")
                .contentType(MediaType.APPLICATION_JSON).content("{\"reason\":\"SPAM\"}"))
                .andExpect(status().isCreated());
        Long reportId = reportRepository.findAll().getFirst().getId();
        User firstAdmin = adminForStageNine();
        User secondAdmin = users.findByEmail("stage9-second-admin@example.com")
                .orElseGet(() -> createLocal("stage9-second-admin@example.com", "second-admin"));
        secondAdmin.changeRole(UserRole.ADMIN);
        secondAdmin = users.saveAndFlush(secondAdmin);
        var start = new java.util.concurrent.CountDownLatch(1);
        final User other = secondAdmin;
        try (var executor = java.util.concurrent.Executors.newFixedThreadPool(2)) {
            var task = (java.util.function.Function<User, java.util.concurrent.Callable<Integer>>) admin -> () -> {
                start.await();
                var auth = UsernamePasswordAuthenticationToken.authenticated(admin.getId(), null,
                        List.of(new SimpleGrantedAuthority("ROLE_ADMIN")));
                return rawMvc.perform(patch("/api/admin/agent-reports/" + reportId)
                        .with(authentication(auth)).with(csrf()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"RESOLVED\"}"))
                        .andReturn().getResponse().getStatus();
            };
            var first = executor.submit(task.apply(firstAdmin));
            var second = executor.submit(task.apply(other));
            start.countDown();
            assertEquals(java.util.Set.of(200, 409), java.util.Set.of(first.get(), second.get()));
        }
        var saved = reportRepository.findById(reportId).orElseThrow();
        assertEquals(com.agentmarket.backend.entity.AgentReportStatus.RESOLVED, saved.getStatus());
        assertNotNull(saved.getReviewedAt());
        assertTrue(java.util.Set.of(firstAdmin.getId(), secondAdmin.getId()).contains(saved.getReviewedBy()));
    }

    @Test
    void privateResponsesAndDeniedRequestsForbidSharedCaching() throws Exception {
        createConfiguredAgent("private_cache", "Private", "Private data", "GPT", true, true);
        User admin = adminForStageNine();
        makePrivate(admin, "private_cache");
        for (String path : List.of("/api/agents", "/api/agents/private_cache",
                "/api/agents/private_cache/versions", "/api/agents/private_cache/versions/1.0.0",
                "/api/agents/private_cache/download", "/api/agents/private_cache/versions/1.0.0/download",
                "/api/mcp/agents", "/api/users/me/agents")) {
            mockMvc.perform(get(path)).andExpect(status().isOk())
                    .andExpect(header().string("Cache-Control", containsString("no-store")));
        }
        rawMvc.perform(get("/api/agents/private_cache"))
                .andExpect(status().isNotFound())
                .andExpect(header().string("Cache-Control", containsString("no-store")));
    }

    @Test
    void repeatedOwnershipMigrationPreservesExistingPrivateVisibility() throws Exception {
        createAgent("restart_visibility", packageFile("agent.zip", zipBytes()));
        User admin = adminForStageNine();
        makePrivate(admin, "restart_visibility");
        String key = agentRepository.findById("restart_visibility").orElseThrow().getPackageStorageKey();
        migration.migrate();
        migration.migrate();
        var saved = agentRepository.findById("restart_visibility").orElseThrow();
        assertEquals(com.agentmarket.backend.entity.AgentVisibility.PRIVATE, saved.getVisibility());
        assertEquals(key, saved.getPackageStorageKey());
        rawMvc.perform(get("/api/agents/restart_visibility")).andExpect(status().isNotFound());
    }

    @Test
    void reportSnapshotsSurviveReporterAndReviewerAccountDeletion() throws Exception {
        createAgent("account_deletion_report", packageFile("agent.zip", zipBytes()));
        User reporter = users.findByEmail("stage9-deleted-reporter@example.com")
                .orElseGet(() -> createLocal("stage9-deleted-reporter@example.com", "reporter"));
        User admin = adminForStageNine();
        mvcAs(reporter).perform(post("/api/agents/account_deletion_report/reports")
                .contentType(MediaType.APPLICATION_JSON).content("{\"reason\":\"OTHER\"}"))
                .andExpect(status().isCreated());
        Long reportId = reportRepository.findAll().getFirst().getId();
        mvcAs(admin).perform(patch("/api/admin/agent-reports/" + reportId)
                .contentType(MediaType.APPLICATION_JSON).content("{\"status\":\"RESOLVED\"}"))
                .andExpect(status().isOk());
        Long reporterId = reporter.getId();
        Long adminId = admin.getId();
        users.deleteById(reporterId);
        users.deleteById(adminId);
        var saved = reportRepository.findById(reportId).orElseThrow();
        assertEquals(reporterId, saved.getReporterId());
        assertEquals(adminId, saved.getReviewedBy());
        assertEquals("account_deletion_report", saved.getAgentId());
    }

    private User adminForStageNine() {
        User admin = users.findByEmail("stage9-admin@example.com")
                .orElseGet(() -> createLocal("stage9-admin@example.com", "admin"));
        admin.changeRole(UserRole.ADMIN);
        return users.saveAndFlush(admin);
    }

    @Test
    void withdrawalTransfersPublicAndPrivateAgentsWithoutChangingVersionsFilesCountsOrReports() throws Exception {
        byte[] oldPackage = zipBytes("old-version");
        createAgent("withdraw_public", packageFile("public.zip", zipBytes("public")));
        createAgent("withdraw_private", packageFile("old.zip", oldPackage));
        String oldKey = agentRepository.findById("withdraw_private").orElseThrow().getPackageStorageKey();
        Map<String, Object> next = validCreateRequest("withdraw_private");
        next.put("version", "1.1.0");
        byte[] newPackage = zipBytes("new-version");
        mockMvc.perform(release("withdraw_private", next,
                packageFile("new.zip", newPackage))).andExpect(status().isCreated());
        User admin = adminForStageNine();
        makePrivate(admin, "withdraw_private");
        rawMvc.perform(get("/api/agents/withdraw_public/download")).andExpect(status().isOk());
        var auth = UsernamePasswordAuthenticationToken.authenticated(owner.getId(), null,
                List.of(new SimpleGrantedAuthority("ROLE_USER")));
        rawMvc.perform(get("/api/agents/withdraw_private/versions/1.0.0/download")
                .with(authentication(auth))).andExpect(status().isOk());
        mockMvc.perform(post("/api/agents/withdraw_public/reports")
                .contentType(MediaType.APPLICATION_JSON).content("{\"reason\":\"SPAM\"}"))
                .andExpect(status().isCreated());
        Long departedId = owner.getId();
        Agent before = agentRepository.findById("withdraw_private").orElseThrow();
        String currentKey = before.getPackageStorageKey();
        long count = before.getDownloadCount();
        mockMvc.perform(delete("/api/users/me").contentType(MediaType.APPLICATION_JSON)
                .content("{\"confirmation\":\"DELETE_MY_ACCOUNT\",\"password\":\"test-password-123\"}"))
                .andExpect(status().isNoContent());
        assertFalse(users.existsById(departedId));
        User system = users.findByEmail(User.SYSTEM_ADMIN_EMAIL).orElseThrow();
        Agent transferred = agentRepository.findById("withdraw_private").orElseThrow();
        assertEquals(system.getId(), transferred.getOwner().getId());
        assertEquals("SYSTEM_ADMIN", transferred.getAuthor());
        assertEquals(com.agentmarket.backend.entity.AgentVisibility.PRIVATE, transferred.getVisibility());
        assertEquals("1.1.0", transferred.getVersion());
        assertEquals(count, transferred.getDownloadCount());
        assertEquals(currentKey, transferred.getPackageStorageKey());
        assertEquals(1, versionRepository.findByAgentId("withdraw_private").size());
        assertArrayEquals(oldPackage, Files.readAllBytes(STORAGE.resolve(oldKey)));
        assertArrayEquals(newPackage, Files.readAllBytes(STORAGE.resolve(currentKey)));
        assertEquals(system.getId(), agentRepository.findById("withdraw_public").orElseThrow().getOwner().getId());
        assertEquals(1, agentRepository.findById("withdraw_public").orElseThrow().getDownloadCount());
        assertNull(reportRepository.findAll().getFirst().getReporterId());
        rawMvc.perform(get("/api/agents/withdraw_public")).andExpect(status().isOk())
                .andExpect(jsonPath("$.author").value("SYSTEM_ADMIN"));
        rawMvc.perform(get("/api/agents/withdraw_private")).andExpect(status().isNotFound());
        mvcAs(admin).perform(get("/api/agents/withdraw_private/versions/1.0.0"))
                .andExpect(status().isOk());
    }

    @Test
    void failedOwnershipTransferRollsBackWithdrawalAndPreservesPackage() throws Exception {
        createAgent("withdraw_rollback", packageFile("keep.zip", zipBytes("keep")));
        User system = users.findByEmail(User.SYSTEM_ADMIN_EMAIL).orElseThrow();
        String key = agentRepository.findById("withdraw_rollback").orElseThrow().getPackageStorageKey();
        jdbc.execute("ALTER TABLE agents ADD CONSTRAINT reject_withdraw_transfer CHECK (owner_id <> "
                + system.getId() + ")");
        try {
            mockMvc.perform(delete("/api/users/me").contentType(MediaType.APPLICATION_JSON)
                    .content("{\"confirmation\":\"DELETE_MY_ACCOUNT\",\"password\":\"test-password-123\"}"))
                    .andExpect(status().isInternalServerError());
        } finally {
            jdbc.execute("ALTER TABLE agents DROP CONSTRAINT reject_withdraw_transfer");
        }
        assertTrue(users.existsById(owner.getId()));
        assertEquals(owner.getId(), agentRepository.findById("withdraw_rollback").orElseThrow().getOwner().getId());
        assertTrue(Files.exists(STORAGE.resolve(key)));
    }

    @Test
    void failedUserDeletionRollsBackAgentTransferAndReportAnonymization() throws Exception {
        createAgent("withdraw_user_failure", packageFile("keep.zip", zipBytes()));
        mockMvc.perform(post("/api/agents/withdraw_user_failure/reports")
                .contentType(MediaType.APPLICATION_JSON).content("{\"reason\":\"SPAM\"}"))
                .andExpect(status().isCreated());
        jdbc.execute("CREATE TABLE withdraw_user_guard (user_id BIGINT PRIMARY KEY, "
                + "CONSTRAINT fk_withdraw_guard FOREIGN KEY (user_id) REFERENCES users(id))");
        jdbc.update("INSERT INTO withdraw_user_guard (user_id) VALUES (?)", owner.getId());
        try {
            mockMvc.perform(delete("/api/users/me").contentType(MediaType.APPLICATION_JSON)
                    .content("{\"confirmation\":\"DELETE_MY_ACCOUNT\",\"password\":\"test-password-123\"}"))
                    .andExpect(status().isInternalServerError());
        } finally {
            jdbc.execute("DROP TABLE withdraw_user_guard");
        }
        assertTrue(users.existsById(owner.getId()));
        assertEquals(owner.getId(), agentRepository.findById("withdraw_user_failure")
                .orElseThrow().getOwner().getId());
        assertEquals(owner.getId(), reportRepository.findAll().getFirst().getReporterId());
    }

    @Test
    void nicknameChangeUpdatesCurrentAgentAuthorWithoutChangingOwnership() throws Exception {
        createAgent("nickname_author", packageFile("agent.zip", zipBytes()));
        Long ownerId = owner.getId();
        mockMvc.perform(patch("/api/users/me").contentType(MediaType.APPLICATION_JSON)
                .content("{\"nickname\":\"  revised author  \"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.nickname").value("revised author"));
        rawMvc.perform(get("/api/agents/nickname_author"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.author").value("revised author"));
        assertEquals(ownerId, agentRepository.findById("nickname_author").orElseThrow().getOwner().getId());
    }

    @Test
    void reviewedReportKeepsHistoryButAnonymizesWithdrawingAdmin() throws Exception {
        createAgent("reviewer_departure", packageFile("agent.zip", zipBytes()));
        mockMvc.perform(post("/api/agents/reviewer_departure/reports")
                .contentType(MediaType.APPLICATION_JSON).content("{\"reason\":\"OTHER\"}"))
                .andExpect(status().isCreated());
        Long reportId = reportRepository.findAll().getFirst().getId();
        User departing = adminForStageNine();
        User remaining = createLocal("remaining-admin@example.com", "remaining");
        remaining.changeRole(UserRole.ADMIN);
        remaining = users.saveAndFlush(remaining);
        mvcAs(departing).perform(patch("/api/admin/agent-reports/" + reportId)
                .contentType(MediaType.APPLICATION_JSON).content("{\"status\":\"RESOLVED\"}"))
                .andExpect(status().isOk());
        mvcAs(departing).perform(delete("/api/users/me").contentType(MediaType.APPLICATION_JSON)
                .content("{\"confirmation\":\"DELETE_MY_ACCOUNT\",\"password\":\"test-password-123\"}"))
                .andExpect(status().isNoContent());
        var report = reportRepository.findById(reportId).orElseThrow();
        assertNull(report.getReviewedBy());
        assertEquals(owner.getId(), report.getReporterId());
        assertEquals(com.agentmarket.backend.entity.AgentReportStatus.RESOLVED, report.getStatus());
        assertNotNull(report.getReviewedAt());
        mvcAs(remaining).perform(get("/api/admin/agent-reports"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].reviewedBy").value(org.hamcrest.Matchers.nullValue()));
    }

    @Test
    void concurrentAgentCreationAndWithdrawalCannotLeaveFormerOwner() throws Exception {
        Long departingId = owner.getId();
        var start = new java.util.concurrent.CountDownLatch(1);
        try (var pool = java.util.concurrent.Executors.newFixedThreadPool(2)) {
            var registration = pool.submit((java.util.concurrent.Callable<Integer>) () -> {
                start.await();
                return mockMvc.perform(register("race_departure", packageFile("race.zip", zipBytes())))
                        .andReturn().getResponse().getStatus();
            });
            var withdrawal = pool.submit((java.util.concurrent.Callable<Integer>) () -> {
                start.await();
                return mockMvc.perform(delete("/api/users/me").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"confirmation\":\"DELETE_MY_ACCOUNT\",\"password\":\"test-password-123\"}"))
                        .andReturn().getResponse().getStatus();
            });
            start.countDown();
            assertEquals(204, withdrawal.get());
            assertTrue(java.util.Set.of(201, 401).contains(registration.get()));
        }
        assertFalse(users.existsById(departingId));
        agentRepository.findById("race_departure").ifPresent(agent -> {
            assertEquals(users.findByEmail(User.SYSTEM_ADMIN_EMAIL).orElseThrow().getId(),
                    agent.getOwner().getId());
            assertTrue(Files.exists(STORAGE.resolve(agent.getPackageStorageKey())));
        });
    }

    @Test
    void mcpJsonUsesConnectorContractAndDoesNotCountAsOriginalDownload() throws Exception {
        Map<String, Object> request = validCreateRequest("connector_json");
        request.put("mcpSupport", true);
        mockMvc.perform(multipart("/api/agents").file(agentPart(request))
                .file(packageFile("original.zip", zipBytes()))).andExpect(status().isCreated());
        var result = rawMvc.perform(get("/api/agents/connector_json/mcp-package"))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Disposition", "attachment; filename=\"agent.json\""))
                .andExpect(header().string("Cache-Control", "no-store"))
                .andReturn();
        assertTrue(result.getResponse().getContentType().startsWith("application/json"));
        String json = new String(result.getResponse().getContentAsByteArray(), java.nio.charset.StandardCharsets.UTF_8);
        var body = objectMapper.readTree(json);
        for (String field : List.of("id", "agentName", "version", "description", "prompt", "inputSchema",
                "outputSchema", "requiredModel", "requiredTools", "browserSupport", "mcpSupport")) {
            assertNotNull(body.get(field), field);
        }
        assertEquals("connector_json", body.get("id").asText());
        assertTrue(body.get("mcpSupport").asBoolean());
        assertEquals("agent-fixture", body.get("author").asText());
        assertNull(body.get("ownerId"));
        assertNull(body.get("packageStorageKey"));
        assertEquals(0, agentRepository.findById("connector_json").orElseThrow().getDownloadCount());
        Map<String, Object> next = validCreateRequest("connector_json");
        next.put("version", "1.1.0");
        next.put("mcpSupport", true);
        next.put("prompt", "new prompt");
        mockMvc.perform(release("connector_json", next, packageFile("new.zip", zipBytes("next"))))
                .andExpect(status().isCreated());
        rawMvc.perform(get("/api/agents/connector_json/mcp-package"))
                .andExpect(jsonPath("$.version").value("1.1.0"))
                .andExpect(jsonPath("$.prompt").value("new prompt"));
        assertEquals(1, versionRepository.findByAgentId("connector_json").size());
    }

    @Test
    void mcpJsonChecksSupportAndPrivateVisibility() throws Exception {
        createAgent("no_mcp", packageFile("plain.zip", zipBytes()));
        rawMvc.perform(get("/api/agents/no_mcp/mcp-package")).andExpect(status().isConflict());
        rawMvc.perform(get("/api/agents/unknown/mcp-package")).andExpect(status().isNotFound());
        Map<String, Object> request = validCreateRequest("private_mcp");
        request.put("mcpSupport", true);
        mockMvc.perform(multipart("/api/agents").file(agentPart(request))
                .file(packageFile("plain.zip", zipBytes()))).andExpect(status().isCreated());
        User admin = adminForStageNine();
        makePrivate(admin, "private_mcp");
        User stranger = createLocal("mcp-stranger@example.com", "stranger");
        rawMvc.perform(get("/api/agents/private_mcp/mcp-package")).andExpect(status().isNotFound());
        mvcAs(stranger).perform(get("/api/agents/private_mcp/mcp-package")).andExpect(status().isNotFound());
        mockMvc.perform(get("/api/agents/private_mcp/mcp-package")).andExpect(status().isOk());
        mvcAs(admin).perform(get("/api/agents/private_mcp/mcp-package")).andExpect(status().isOk());
        assertEquals(0, agentRepository.findById("private_mcp").orElseThrow().getDownloadCount());
    }

    @Test
    void reservedConnectorToolNamesCannotBeRegistered() throws Exception {
        for (String id : List.of("list_agents", "refresh_agents", "LIST_AGENTS", "REFRESH_AGENTS")) {
            mockMvc.perform(register(id, packageFile("plain.zip", zipBytes())))
                    .andExpect(status().isBadRequest());
            assertFalse(agentRepository.existsById(id));
        }
    }

    @Test
    void browserZipIsValidatedOnRegistrationAndReleaseWithoutChangingOlderFile() throws Exception {
        Map<String, Object> first = validCreateRequest("browser_package");
        first.put("browserSupport", true);
        byte[] original = browserZip(first);
        mockMvc.perform(multipart("/api/agents").file(agentPart(first))
                .file(packageFile("browser.zip", original))).andExpect(status().isCreated());
        String oldKey = agentRepository.findById("browser_package").orElseThrow().getPackageStorageKey();
        Map<String, Object> next = validCreateRequest("browser_package");
        next.put("browserSupport", true);
        next.put("version", "1.1.0");
        next.put("prompt", "new workflow description");
        byte[] newer = browserZip(next);
        mockMvc.perform(release("browser_package", next, packageFile("browser-2.zip", newer)))
                .andExpect(status().isCreated());
        assertArrayEquals(original, Files.readAllBytes(STORAGE.resolve(oldKey)));
        assertEquals(oldKey, versionRepository.findByAgentIdAndVersion("browser_package", "1.0.0")
                .orElseThrow().getPackageStorageKey());
        assertArrayEquals(newer, Files.readAllBytes(STORAGE.resolve(
                agentRepository.findById("browser_package").orElseThrow().getPackageStorageKey())));
    }

    @Test
    void browserPackageRejectsManifestAndWorkflowErrorsBeforeStorage() throws Exception {
        Map<String, Object> agent = validCreateRequest("bad_browser");
        agent.put("browserSupport", true);
        Map<String, Object> manifest = browserManifest(agent);
        Map<String, Object> workflow = browserWorkflow();
        for (String key : List.of("agentId", "agentName", "version", "runtime", "entrypoint",
                "requiredModel", "requiredTools", "inputSchema", "outputSchema", "manifestVersion")) {
            Map<String, Object> invalid = new LinkedHashMap<>(manifest);
            invalid.put(key, "wrong");
            rejectBrowserRegistration(agent, browserZipFiles(objectMapper.writeValueAsBytes(invalid),
                    objectMapper.writeValueAsBytes(workflow)));
        }
        Map<String, Object> missing = new LinkedHashMap<>(manifest);
        missing.remove("agentId");
        rejectBrowserRegistration(agent, browserZipFiles(objectMapper.writeValueAsBytes(missing),
                objectMapper.writeValueAsBytes(workflow)));
        Map<String, Object> differentSchema = new LinkedHashMap<>(manifest);
        differentSchema.put("inputSchema", Map.of("type", "object", "properties",
                Map.of("other", Map.of("type", "string"))));
        rejectBrowserRegistration(agent, browserZipFiles(objectMapper.writeValueAsBytes(differentSchema),
                objectMapper.writeValueAsBytes(workflow)));
        rejectBrowserRegistration(agent, browserZipFiles("{".getBytes(java.nio.charset.StandardCharsets.UTF_8),
                objectMapper.writeValueAsBytes(workflow)));
        rejectBrowserRegistration(agent, browserZipFiles(objectMapper.writeValueAsBytes(manifest),
                "{".getBytes(java.nio.charset.StandardCharsets.UTF_8)));
        for (Map<String, Object> invalid : List.of(
                Map.<String, Object>of("workflowVersion", "2.0", "steps", workflow.get("steps"), "output", workflow.get("output")),
                Map.<String, Object>of("workflowVersion", "1.0", "steps", List.of(), "output", workflow.get("output")),
                Map.<String, Object>of("workflowVersion", "1.0", "output", workflow.get("output")),
                Map.<String, Object>of("workflowVersion", "1.0", "steps", workflow.get("steps"), "output", Map.of("ref", "steps.absent.output")),
                Map.<String, Object>of("workflowVersion", "1.0", "steps", List.of(Map.of("id", "x", "type", "branch")), "output", Map.of("ref", "steps.x.output")),
                Map.<String, Object>of("workflowVersion", "1.0", "steps", List.of(Map.of("id", "x", "type", "llm", "variables", Map.of())), "output", Map.of("ref", "steps.x.output")),
                Map.<String, Object>of("workflowVersion", "1.0", "steps", List.of(Map.of("id", "x", "type", "tool", "tool", "unknown", "arguments", Map.of())), "output", Map.of("ref", "steps.x.output")),
                Map.<String, Object>of("workflowVersion", "1.0", "steps", List.of(Map.of("id", "x", "type", "llm", "prompt", "go", "variables", Map.of("v", Map.of("ref", "steps.x.output")))), "output", Map.of("ref", "steps.x.output")),
                Map.<String, Object>of("workflowVersion", "1.0", "steps", List.of(Map.of("id", "x", "type", "llm", "prompt", "go", "variables", Map.of("v", Map.of("ref", "input.unknown")))), "output", Map.of("ref", "steps.x.output")))) {
            rejectBrowserRegistration(agent, browserZipFiles(objectMapper.writeValueAsBytes(manifest),
                    objectMapper.writeValueAsBytes(invalid)));
        }
    }

    @Test
    void browserZipRejectsMissingExtraUnsafeDuplicateAndOversizedEntries() throws Exception {
        Map<String, Object> agent = validCreateRequest("unsafe_browser");
        agent.put("browserSupport", true);
        byte[] manifest = objectMapper.writeValueAsBytes(browserManifest(agent));
        byte[] workflow = objectMapper.writeValueAsBytes(browserWorkflow());
        rejectBrowserRegistration(agent, zipEntries(Map.of("manifest.json", manifest)));
        rejectBrowserRegistration(agent, zipEntries(Map.of("workflow.json", workflow)));
        rejectBrowserRegistration(agent, zipEntries(Map.of("manifest.json", manifest,
                "workflow.json", workflow, "extra.txt", new byte[]{1})));
        rejectBrowserRegistration(agent, zipEntries(Map.of("../manifest.json", manifest,
                "workflow.json", workflow)));
        rejectBrowserRegistration(agent, zipEntries(Map.of("/manifest.json", manifest,
                "workflow.json", workflow)));
        rejectBrowserRegistration(agent, zipEntries(Map.of("nested/manifest.json", manifest,
                "workflow.json", workflow)));
        byte[] duplicate = browserZipFiles(manifest, workflow);
        replaceAscii(duplicate, "workflow.json", "manifest.json");
        rejectBrowserRegistration(agent, duplicate);
        rejectBrowserRegistration(agent, browserZipFiles(new byte[]{(byte) 0xc3, (byte) 0x28}, workflow));
        rejectBrowserRegistration(agent, browserZipFiles(" ".repeat(130_000).getBytes(
                java.nio.charset.StandardCharsets.UTF_8), workflow));
        rejectBrowserRegistration(agent, browserZipFiles(" ".repeat(120_000).getBytes(
                java.nio.charset.StandardCharsets.UTF_8), workflow));
        rejectBrowserRegistration(agent, packageBytes("not a ZIP"));
        mockMvc.perform(multipart("/api/agents").file(agentPart(agent))
                .file(packageFile("browser.tar.gz", tarGzBytes()))).andExpect(status().isBadRequest());
    }

    @Test
    void browserWorkflowAcceptsPriorOutputAndRejectsFutureOrDuplicateSteps() throws Exception {
        Map<String, Object> agent = validCreateRequest("step_browser");
        agent.put("browserSupport", true);
        byte[] manifest = objectMapper.writeValueAsBytes(browserManifest(agent));
        Map<String, Object> llm = Map.of("id", "analyze", "type", "llm", "prompt", "Analyze",
                "variables", Map.of("text", Map.of("ref", "input.text")));
        Map<String, Object> tool = Map.of("id", "search", "type", "tool", "tool", "file_reader",
                "arguments", Map.of("query", Map.of("ref", "steps.analyze.output")));
        Map<String, Object> workflow = Map.of("workflowVersion", "1.0", "steps", List.of(llm, tool),
                "output", Map.of("ref", "steps.search.output"));
        mockMvc.perform(multipart("/api/agents").file(agentPart(agent)).file(packageFile("browser.zip",
                browserZipFiles(manifest, objectMapper.writeValueAsBytes(workflow)))))
                .andExpect(status().isCreated());
        Map<String, Object> other = validCreateRequest("future_browser");
        other.put("browserSupport", true);
        Map<String, Object> future = Map.of("workflowVersion", "1.0", "steps", List.of(
                Map.of("id", "analyze", "type", "llm", "prompt", "Analyze",
                        "variables", Map.of("text", Map.of("ref", "steps.search.output"))), tool),
                "output", Map.of("ref", "steps.search.output"));
        rejectBrowserRegistration(other, browserZipFiles(objectMapper.writeValueAsBytes(browserManifest(other)),
                objectMapper.writeValueAsBytes(future)));
        Map<String, Object> duplicate = Map.of("workflowVersion", "1.0", "steps", List.of(llm, llm),
                "output", Map.of("ref", "steps.analyze.output"));
        rejectBrowserRegistration(other, browserZipFiles(objectMapper.writeValueAsBytes(browserManifest(other)),
                objectMapper.writeValueAsBytes(duplicate)));
    }

    @Test
    void rejectedBrowserReleasePreservesDatabaseAndOldPackage() throws Exception {
        Map<String, Object> first = validCreateRequest("browser_rollback");
        first.put("browserSupport", true);
        byte[] original = browserZip(first);
        mockMvc.perform(multipart("/api/agents").file(agentPart(first))
                .file(packageFile("first.zip", original))).andExpect(status().isCreated());
        String oldKey = agentRepository.findById("browser_rollback").orElseThrow().getPackageStorageKey();
        Map<String, Object> next = validCreateRequest("browser_rollback");
        next.put("browserSupport", true);
        next.put("version", "1.1.0");
        mockMvc.perform(release("browser_rollback", next, packageFile("wrong.zip", zipBytes())))
                .andExpect(status().isBadRequest());
        assertEquals("1.0.0", agentRepository.findById("browser_rollback").orElseThrow().getVersion());
        assertTrue(versionRepository.findByAgentId("browser_rollback").isEmpty());
        assertArrayEquals(original, Files.readAllBytes(STORAGE.resolve(oldKey)));
        jdbc.execute("alter table agent_versions add constraint reject_browser_snapshot check (version <> '1.0.0')");
        try {
            mockMvc.perform(release("browser_rollback", next,
                    packageFile("second.zip", browserZip(next)))).andExpect(status().isInternalServerError());
            assertEquals("1.0.0", agentRepository.findById("browser_rollback").orElseThrow().getVersion());
            assertArrayEquals(original, Files.readAllBytes(STORAGE.resolve(oldKey)));
            try (var paths = Files.list(STORAGE)) {
                assertEquals(List.of(oldKey), paths.map(path -> path.getFileName().toString()).toList());
            }
        } finally {
            jdbc.execute("alter table agent_versions drop constraint reject_browser_snapshot");
        }
    }

    private byte[] zipEntries(Map<String, byte[]> entries) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(bytes)) {
            for (var entry : entries.entrySet()) {
                zip.putNextEntry(new ZipEntry(entry.getKey()));
                zip.write(entry.getValue());
                zip.closeEntry();
            }
        }
        return bytes.toByteArray();
    }

    private void replaceAscii(byte[] bytes, String before, String after) {
        byte[] oldName = before.getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        byte[] newName = after.getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        assertEquals(oldName.length, newName.length);
        for (int i = 0; i <= bytes.length - oldName.length; i++) {
            boolean equal = true;
            for (int j = 0; j < oldName.length; j++) equal &= bytes[i + j] == oldName[j];
            if (equal) System.arraycopy(newName, 0, bytes, i, newName.length);
        }
    }

    private byte[] packageBytes(String value) {
        return value.getBytes(java.nio.charset.StandardCharsets.UTF_8);
    }

    private void rejectBrowserRegistration(Map<String, Object> agent, byte[] zip) throws Exception {
        long before;
        try (var files = Files.list(STORAGE)) { before = files.count(); }
        mockMvc.perform(multipart("/api/agents").file(agentPart(agent))
                .file(packageFile("browser.zip", zip))).andExpect(status().isBadRequest());
        assertFalse(agentRepository.existsById((String) agent.get("id")));
        try (var files = Files.list(STORAGE)) { assertEquals(before, files.count()); }
    }

    private void makePrivate(User admin, String id) throws Exception {
        mvcAs(admin).perform(patch("/api/admin/agents/" + id + "/visibility")
                .contentType(MediaType.APPLICATION_JSON).content("{\"visibility\":\"PRIVATE\"}"))
                .andExpect(status().isOk());
    }

    private void makePublic(User admin, String id) throws Exception {
        mvcAs(admin).perform(patch("/api/admin/agents/" + id + "/visibility")
                .contentType(MediaType.APPLICATION_JSON).content("{\"visibility\":\"PUBLIC\"}"))
                .andExpect(status().isOk());
    }

    private Agent legacyAgent(String id) {
        Agent legacy = new Agent(id);
        legacy.setAgentName("Legacy Agent");
        legacy.setVersion("1.0.0");
        legacy.setDescription("Existing Agent");
        legacy.setPrompt("Keep existing prompt");
        legacy.setInputSchema("{}");
        legacy.setOutputSchema("{}");
        legacy.setAuthor("old-author");
        return legacy;
    }

    private Map<String, Object> validUpdateRequest() {
        Map<String, Object> update = validCreateRequest("unused");
        update.remove("id");
        return update;
    }

    @Test
    void releasesAndReadsIndependentVersionsAndOriginalPackages() throws Exception {
        byte[] original = zipBytes();
        byte[] replacement = zipBytes("new package");
        createAgent("history", packageFile("old.zip", original));
        String oldKey = agentRepository.findById("history").orElseThrow().getPackageStorageKey();

        Map<String, Object> next = validCreateRequest("history");
        next.put("version", "1.10.0");
        next.put("agentName", "New release name");
        next.put("prompt", "New release prompt");
        next.put("ownerId", 999L);
        next.put("author", "spoofed");
        mockMvc.perform(release("history", next, packageFile("new.zip", replacement)))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.version").value("1.10.0"));

        Agent current = agentRepository.findById("history").orElseThrow();
        String newKey = current.getPackageStorageKey();
        assertNotEquals(oldKey, newKey);
        assertEquals(owner.getId(), current.getOwner().getId());
        assertArrayEquals(original, Files.readAllBytes(STORAGE.resolve(oldKey)));
        assertArrayEquals(replacement, Files.readAllBytes(STORAGE.resolve(newKey)));
        assertEquals(1, versionRepository.findByAgentId("history").size());

        rawMvc.perform(get("/api/agents/history/versions"))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].version").value("1.10.0"))
                .andExpect(jsonPath("$[0].current").value(true))
                .andExpect(jsonPath("$[1].version").value("1.0.0"))
                .andExpect(jsonPath("$[1].current").value(false));
        rawMvc.perform(get("/api/agents/history/versions/1.0.0"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.prompt").value("Analyze the input text"));
        rawMvc.perform(get("/api/agents/history/versions/1.10.0"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.prompt").value("New release prompt"));
        assertArrayEquals(original, rawMvc.perform(get("/api/agents/history/versions/1.0.0/download"))
                .andExpect(status().isOk()).andExpect(header().string("Content-Type", "application/zip"))
                .andReturn().getResponse().getContentAsByteArray());
        assertArrayEquals(replacement, rawMvc.perform(get("/api/agents/history/versions/1.10.0/download"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
        assertArrayEquals(replacement, rawMvc.perform(get("/api/agents/history/download"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());

        Map<String, Object> display = new LinkedHashMap<>(next);
        display.remove("id");
        display.put("agentName", "Marketplace name");
        display.put("description", "Marketplace description");
        mockMvc.perform(put("/api/agents/history").contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsBytes(display))).andExpect(status().isOk());
        rawMvc.perform(get("/api/agents/history/versions/1.10.0"))
                .andExpect(jsonPath("$.agentName").value("New release name"));
        rawMvc.perform(get("/api/agents/history"))
                .andExpect(jsonPath("$.agentName").value("Marketplace name"));
    }

    @Test
    void rejectsInvalidDuplicateAndOlderVersionsWithoutChangingFiles() throws Exception {
        createAgent("sequence", packageFile("first.zip", zipBytes()));
        Map<String, Object> request = validCreateRequest("sequence");
        request.put("version", "2.0.0");
        mockMvc.perform(release("sequence", request, packageFile("second.zip", zipBytes("second"))))
                .andExpect(status().isCreated());
        String key = agentRepository.findById("sequence").orElseThrow().getPackageStorageKey();
        mockMvc.perform(release("sequence", request, packageFile("duplicate.zip", zipBytes())))
                .andExpect(status().isConflict());
        request.put("version", "1.5.0");
        mockMvc.perform(release("sequence", request, packageFile("older.zip", zipBytes())))
                .andExpect(status().isConflict());
        request.put("version", "2.0.0-beta");
        mockMvc.perform(release("sequence", request, packageFile("invalid.zip", zipBytes())))
                .andExpect(status().isBadRequest());
        request.put("version", "3.0.0");
        request.put("id", "different");
        mockMvc.perform(release("sequence", request, packageFile("different.zip", zipBytes())))
                .andExpect(status().isBadRequest());
        assertEquals("2.0.0", agentRepository.findById("sequence").orElseThrow().getVersion());
        assertEquals(key, agentRepository.findById("sequence").orElseThrow().getPackageStorageKey());
        assertEquals(1, versionRepository.findByAgentId("sequence").size());
        rawMvc.perform(get("/api/agents/sequence/versions/unknown"))
                .andExpect(status().isNotFound());
    }

    @Test
    void releaseRequiresOwnerOrAdminAndDeletionCleansEveryVersion() throws Exception {
        createAgent("version_permissions", packageFile("old.zip", zipBytes()));
        String oldKey = agentRepository.findById("version_permissions").orElseThrow().getPackageStorageKey();
        Map<String, Object> next = validCreateRequest("version_permissions");
        next.put("version", "1.1.0");
        User stranger = createLocal("version-stranger@example.com", "stranger");
        rawMvc.perform(release("version_permissions", next, packageFile("new.zip", zipBytes())).with(csrf()))
                .andExpect(status().isUnauthorized());
        mvcAs(stranger).perform(release("version_permissions", next, packageFile("new.zip", zipBytes())))
                .andExpect(status().isForbidden());
        User admin = createLocal("version-admin@example.com", "admin");
        admin.changeRole(UserRole.ADMIN);
        users.saveAndFlush(admin);
        mvcAs(admin).perform(release("version_permissions", next, packageFile("new.zip", zipBytes("new"))))
                .andExpect(status().isCreated());
        String newKey = agentRepository.findById("version_permissions").orElseThrow().getPackageStorageKey();
        mvcAs(stranger).perform(delete("/api/agents/version_permissions")).andExpect(status().isForbidden());
        assertTrue(Files.exists(STORAGE.resolve(oldKey)));
        assertTrue(Files.exists(STORAGE.resolve(newKey)));
        mockMvc.perform(delete("/api/agents/version_permissions")).andExpect(status().isNoContent());
        assertFalse(agentRepository.existsById("version_permissions"));
        assertTrue(versionRepository.findByAgentId("version_permissions").isEmpty());
        assertFalse(Files.exists(STORAGE.resolve(oldKey)));
        assertFalse(Files.exists(STORAGE.resolve(newKey)));
    }

    @Test
    void putCannotChangeReleasedSettings() throws Exception {
        createAgent("immutable", packageFile("original.zip", zipBytes()));
        Map<String, Object> update = validUpdateRequest();
        update.put("prompt", "tampered");
        mockMvc.perform(put("/api/agents/immutable").contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsBytes(update)))
                .andExpect(status().isConflict());
        assertEquals("Analyze the input text", agentRepository.findById("immutable").orElseThrow().getPrompt());
    }

    @Test
    void failedDatabaseWriteRollsBackAndRemovesOnlyNewPackage() throws Exception {
        byte[] originalPackage = zipBytes();
        createAgent("rollback_version", packageFile("old.zip", originalPackage));
        String oldKey = agentRepository.findById("rollback_version").orElseThrow().getPackageStorageKey();
        jdbc.execute("alter table agent_versions add constraint reject_snapshot check (version <> '1.0.0')");
        try {
            Map<String, Object> next = validCreateRequest("rollback_version");
            next.put("version", "1.1.0");
            mockMvc.perform(release("rollback_version", next, packageFile("new.zip", zipBytes("new"))))
                    .andExpect(status().isInternalServerError());
            assertEquals("1.0.0", agentRepository.findById("rollback_version").orElseThrow().getVersion());
            assertTrue(versionRepository.findByAgentId("rollback_version").isEmpty());
            assertArrayEquals(originalPackage, Files.readAllBytes(STORAGE.resolve(oldKey)));
            try (var paths = Files.list(STORAGE)) {
                assertEquals(List.of(oldKey), paths.map(path -> path.getFileName().toString()).toList());
            }
        } finally {
            jdbc.execute("alter table agent_versions drop constraint reject_snapshot");
        }
    }

    @Test
    void simultaneousReleaseRequestsCannotArchiveTheSameVersionTwice() throws Exception {
        createAgent("parallel", packageFile("old.zip", zipBytes()));
        var pool = java.util.concurrent.Executors.newFixedThreadPool(2);
        var ready = new java.util.concurrent.CountDownLatch(2);
        var start = new java.util.concurrent.CountDownLatch(1);
        try {
            java.util.concurrent.Callable<Boolean> attempt = () -> {
                ready.countDown();
                start.await();
                var request = objectMapper.readValue(objectMapper.writeValueAsBytes(validCreateRequest("parallel")),
                        com.agentmarket.backend.dto.AgentCreateRequest.class);
                request.setVersion("1.1.0");
                try {
                    versionService.release("parallel", request, packageFile("new.zip", zipBytes("parallel")), owner.getId());
                    return true;
                } catch (AgentVersionConflictException exception) {
                    return false;
                }
            };
            var first = pool.submit(attempt);
            var second = pool.submit(attempt);
            assertTrue(ready.await(5, java.util.concurrent.TimeUnit.SECONDS));
            start.countDown();
            int completed = (first.get(15, java.util.concurrent.TimeUnit.SECONDS) ? 1 : 0)
                    + (second.get(15, java.util.concurrent.TimeUnit.SECONDS) ? 1 : 0);
            assertEquals(1, completed);
            assertEquals("1.1.0", agentRepository.findById("parallel").orElseThrow().getVersion());
            assertEquals(1, versionRepository.findByAgentId("parallel").size());
            try (var paths = Files.list(STORAGE)) {
                assertEquals(2, paths.count());
            }
        } finally {
            start.countDown();
            pool.shutdownNow();
        }
    }

    @Test
    void versionListUsesNumericOrderAndEveryReleaseKeepsItsOwnSnapshot() throws Exception {
        createAgent("numeric_versions", packageFile("one.zip", zipBytes("one")));
        Map<String, Object> second = validCreateRequest("numeric_versions");
        second.put("version", "1.2.0");
        second.put("prompt", "Prompt 1.2");
        byte[] secondPackage = zipBytes("two");
        mockMvc.perform(release("numeric_versions", second, packageFile("two.zip", secondPackage)))
                .andExpect(status().isCreated());
        Map<String, Object> third = new LinkedHashMap<>(second);
        third.put("version", "1.10.0");
        third.put("prompt", "Prompt 1.10");
        mockMvc.perform(release("numeric_versions", third, packageFile("ten.zip", zipBytes("ten"))))
                .andExpect(status().isCreated());
        rawMvc.perform(get("/api/agents/numeric_versions/versions"))
                .andExpect(jsonPath("$[0].version").value("1.10.0"))
                .andExpect(jsonPath("$[1].version").value("1.2.0"))
                .andExpect(jsonPath("$[2].version").value("1.0.0"));
        rawMvc.perform(get("/api/agents/numeric_versions/versions/1.2.0"))
                .andExpect(jsonPath("$.prompt").value("Prompt 1.2"));
        rawMvc.perform(get("/api/agents/numeric_versions/versions/1.0.0"))
                .andExpect(jsonPath("$.prompt").value("Analyze the input text"));
        assertEquals(2, versionRepository.findByAgentId("numeric_versions").size());
        assertArrayEquals(secondPackage, rawMvc.perform(get("/api/agents/numeric_versions/versions/1.2.0/download"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
    }

    @Test
    void invalidPackageDoesNotArchiveCurrentVersionAndMissingVersionFileReturns404() throws Exception {
        createAgent("invalid_version_file", packageFile("old.zip", zipBytes()));
        String originalKey = agentRepository.findById("invalid_version_file").orElseThrow().getPackageStorageKey();
        Map<String, Object> next = validCreateRequest("invalid_version_file");
        next.put("version", "1.1.0");
        mockMvc.perform(release("invalid_version_file", next, packageFile("bad.zip", new byte[]{1, 2, 3})))
                .andExpect(status().isBadRequest());
        assertEquals("1.0.0", agentRepository.findById("invalid_version_file").orElseThrow().getVersion());
        assertTrue(versionRepository.findByAgentId("invalid_version_file").isEmpty());
        assertTrue(Files.exists(STORAGE.resolve(originalKey)));
        byte[] tar = tarGzBytes();
        mockMvc.perform(release("invalid_version_file", next, packageFile("new.tar.gz", tar)))
                .andExpect(status().isCreated());
        String currentKey = agentRepository.findById("invalid_version_file").orElseThrow().getPackageStorageKey();
        assertArrayEquals(tar, rawMvc.perform(get("/api/agents/invalid_version_file/versions/1.1.0/download"))
                .andExpect(status().isOk()).andExpect(header().string("Content-Type", "application/gzip"))
                .andReturn().getResponse().getContentAsByteArray());
        Files.delete(STORAGE.resolve(currentKey));
        rawMvc.perform(get("/api/agents/invalid_version_file/versions/1.1.0/download"))
                .andExpect(status().isNotFound());
        rawMvc.perform(get("/api/agents/invalid_version_file/versions/1.0.0/download"))
                .andExpect(status().isOk());
    }

    @Test
    void versionInputRejectsLeadingZerosPrereleaseWrongPartsAndOverflowWithoutChangingStorage() throws Exception {
        byte[] original = zipBytes();
        createAgent("version_inputs", packageFile("original.zip", original));
        String key = agentRepository.findById("version_inputs").orElseThrow().getPackageStorageKey();
        Map<String, Object> request = validCreateRequest("version_inputs");
        for (String invalid : List.of("1.02.3", "01.2.3", "1.2.3-beta", "1.2", "1.2.3.4",
                "-1.2.3", "999999999999999999999.0.0")) {
            request.put("version", invalid);
            mockMvc.perform(release("version_inputs", request, packageFile("invalid.zip", zipBytes())))
                    .andExpect(status().isBadRequest());
            assertEquals("1.0.0", agentRepository.findById("version_inputs").orElseThrow().getVersion());
            assertTrue(versionRepository.findByAgentId("version_inputs").isEmpty());
            assertArrayEquals(original, Files.readAllBytes(STORAGE.resolve(key)));
            try (var paths = Files.list(STORAGE)) { assertEquals(1, paths.count()); }
        }
        for (String invalid : List.of("01.2.3", "999999999999999999999.0.0")) {
            Map<String, Object> registration = validCreateRequest("invalid_registration");
            registration.put("version", invalid);
            mockMvc.perform(multipart("/api/agents").file(agentPart(registration))
                    .file(packageFile("invalid.zip", zipBytes()))).andExpect(status().isBadRequest());
            assertFalse(agentRepository.existsById("invalid_registration"));
            try (var paths = Files.list(STORAGE)) { assertEquals(1, paths.count()); }
        }
        request.put("version", "1.2.3");
        mockMvc.perform(release("version_inputs", request, packageFile("valid.zip", zipBytes("valid"))))
                .andExpect(status().isCreated());
        mockMvc.perform(release("version_inputs", request, packageFile("same.zip", zipBytes())))
                .andExpect(status().isConflict());
        request.put("version", "1.2.2");
        mockMvc.perform(release("version_inputs", request, packageFile("lower.zip", zipBytes())))
                .andExpect(status().isConflict());
        assertEquals("1.2.3", agentRepository.findById("version_inputs").orElseThrow().getVersion());
    }

    @Test
    void initialReleaseNameAndDescriptionSurviveDisplayEditAndArchive() throws Exception {
        createAgent("initial_display", packageFile("old.zip", zipBytes()));
        Map<String, Object> display = validUpdateRequest();
        display.put("agentName", "Marketplace renamed");
        display.put("description", "Marketplace revised description");
        mockMvc.perform(put("/api/agents/initial_display").contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsBytes(display))).andExpect(status().isOk());
        Map<String, Object> next = validCreateRequest("initial_display");
        next.put("version", "1.1.0");
        next.put("agentName", "Release 1.1 name");
        mockMvc.perform(release("initial_display", next, packageFile("new.zip", zipBytes("new"))))
                .andExpect(status().isCreated());
        rawMvc.perform(get("/api/agents/initial_display/versions/1.0.0"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.agentName").value("Analysis Agent"))
                .andExpect(jsonPath("$.description").value("Analyzes text"));
        assertEquals("Analysis Agent", versionRepository.findByAgentIdAndVersion("initial_display", "1.0.0")
                .orElseThrow().getAgentName());
    }

    @Test
    void legacyRowWithoutInitialReleaseFieldsCannotReconstructEarlierDisplayValues() throws Exception {
        createAgent("legacy_display", packageFile("old.zip", zipBytes()));
        jdbc.update("update agents set release_agent_name = null, release_description = null where id = ?",
                "legacy_display");
        Map<String, Object> display = validUpdateRequest();
        display.put("agentName", "Legacy changed display");
        display.put("description", "Legacy changed description");
        mockMvc.perform(put("/api/agents/legacy_display").contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsBytes(display))).andExpect(status().isOk());
        Map<String, Object> next = validCreateRequest("legacy_display");
        next.put("version", "1.1.0");
        mockMvc.perform(release("legacy_display", next, packageFile("new.zip", zipBytes("new"))))
                .andExpect(status().isCreated());
        rawMvc.perform(get("/api/agents/legacy_display/versions/1.0.0"))
                .andExpect(jsonPath("$.agentName").value("Legacy changed display"))
                .andExpect(jsonPath("$.description").value("Legacy changed description"));
    }

    @Test
    void commitPhaseFailureRollsBackDatabaseAndRemovesOnlyAttemptedPackage() throws Exception {
        byte[] original = zipBytes("original");
        byte[] previous = zipBytes("previous");
        createAgent("commit_guard", packageFile("original.zip", original));
        String oldKey = agentRepository.findById("commit_guard").orElseThrow().getPackageStorageKey();
        Map<String, Object> second = validCreateRequest("commit_guard");
        second.put("version", "1.1.0");
        mockMvc.perform(release("commit_guard", second, packageFile("previous.zip", previous)))
                .andExpect(status().isCreated());
        String currentKey = agentRepository.findById("commit_guard").orElseThrow().getPackageStorageKey();
        var third = objectMapper.readValue(objectMapper.writeValueAsBytes(validCreateRequest("commit_guard")),
                com.agentmarket.backend.dto.AgentCreateRequest.class);
        third.setVersion("1.2.0");
        assertThrows(IllegalStateException.class, () -> new TransactionTemplate(transactionManager).execute(status -> {
            // Service가 반환한 뒤 최종 커밋 전에 실패시켜 afterCompletion(ROLLED_BACK)을 확인한다.
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override public void beforeCommit(boolean readOnly) {
                    throw new IllegalStateException("test-only commit failure");
                }
            });
            versionService.release("commit_guard", third, packageFile("attempt.zip", zipBytesUnchecked()), owner.getId());
            return null;
        }));
        assertEquals("1.1.0", agentRepository.findById("commit_guard").orElseThrow().getVersion());
        assertEquals(1, versionRepository.findByAgentId("commit_guard").size());
        assertArrayEquals(original, Files.readAllBytes(STORAGE.resolve(oldKey)));
        assertArrayEquals(previous, Files.readAllBytes(STORAGE.resolve(currentKey)));
        try (var paths = Files.list(STORAGE)) {
            assertEquals(java.util.Set.of(oldKey, currentKey),
                    paths.map(path -> path.getFileName().toString()).collect(java.util.stream.Collectors.toSet()));
        }
    }

    @Test
    void fileCopyFailureLeavesPreviousDatabaseAndPackagesUntouched() throws Exception {
        createAgent("copy_guard", packageFile("old.zip", zipBytes()));
        String oldKey = agentRepository.findById("copy_guard").orElseThrow().getPackageStorageKey();
        var request = objectMapper.readValue(objectMapper.writeValueAsBytes(validCreateRequest("copy_guard")),
                com.agentmarket.backend.dto.AgentCreateRequest.class);
        request.setVersion("1.1.0");
        var broken = new MockMultipartFile("file", "broken.zip", "application/zip", zipBytes()) {
            @Override public java.io.InputStream getInputStream() throws IOException {
                throw new IOException("test-only input failure");
            }
        };
        assertThrows(AgentFileException.class,
                () -> versionService.release("copy_guard", request, broken, owner.getId()));
        assertEquals("1.0.0", agentRepository.findById("copy_guard").orElseThrow().getVersion());
        assertTrue(versionRepository.findByAgentId("copy_guard").isEmpty());
        assertTrue(Files.exists(STORAGE.resolve(oldKey)));
        try (var paths = Files.list(STORAGE)) { assertEquals(1, paths.count()); }
    }

    @Test
    @ExtendWith(OutputCaptureExtension.class)
    void failedRollbackFileCleanupIsLoggedForLaterReconciliation(CapturedOutput output) throws Exception {
        createAgent("cleanup_log", packageFile("old.zip", zipBytes()));
        String oldKey = agentRepository.findById("cleanup_log").orElseThrow().getPackageStorageKey();
        jdbc.execute("alter table agent_versions add constraint reject_cleanup_snapshot check (version <> '1.0.0')");
        try {
            doThrow(new IOException("test-only cleanup failure")).when(fileStorage).delete(anyString());
            Map<String, Object> next = validCreateRequest("cleanup_log");
            next.put("version", "1.1.0");
            mockMvc.perform(release("cleanup_log", next, packageFile("attempt.zip", zipBytes("attempt"))))
                    .andExpect(status().isInternalServerError());
            assertTrue(output.getAll().contains("배포 실패 파일 정리에 실패했습니다."));
            assertEquals("1.0.0", agentRepository.findById("cleanup_log").orElseThrow().getVersion());
            assertTrue(Files.exists(STORAGE.resolve(oldKey)));
        } finally {
            reset(fileStorage);
            jdbc.execute("alter table agent_versions drop constraint reject_cleanup_snapshot");
            // 오류 주입으로 남긴 고아 파일은 테스트 저장소에서만 제거한다.
            try (var paths = Files.list(STORAGE)) {
                for (Path path : paths.toList()) {
                    if (!path.getFileName().toString().equals(oldKey)) Files.deleteIfExists(path);
                }
            }
        }
    }

    @Test
    void registrationRejectsInvalidInputAndOutputSchemasBeforeSavingPackage() throws Exception {
        Map<String, Object> request = validCreateRequest("bad_input_schema");
        request.put("inputSchema", Map.of("type", "object", "properties", List.of("text")));
        mockMvc.perform(multipart("/api/agents").file(agentPart(request))
                        .file(packageFile("bad-input.zip", zipBytes())))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message", containsString("inputSchema.properties")));
        assertFalse(agentRepository.existsById("bad_input_schema"));
        assertEquals(0, fileCount());

        request = validCreateRequest("bad_output_schema");
        request.put("outputSchema", Map.of("type", "object", "properties", Map.of("result", Map.of("type", "array"))));
        mockMvc.perform(multipart("/api/agents").file(agentPart(request))
                        .file(packageFile("bad-output.zip", zipBytes())))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message", containsString("outputSchema.properties.result.items")));
        assertFalse(agentRepository.existsById("bad_output_schema"));
        assertEquals(0, fileCount());

        for (Object topLevel : List.of(List.of("text"), "text")) {
            request = validCreateRequest("wrong_top_level");
            request.put("inputSchema", topLevel);
            mockMvc.perform(multipart("/api/agents").file(agentPart(request))
                            .file(packageFile("wrong-top.zip", zipBytes())))
                    .andExpect(status().isBadRequest());
            assertFalse(agentRepository.existsById("wrong_top_level"));
            assertEquals(0, fileCount());
        }
        request = validCreateRequest("null_schema");
        request.put("inputSchema", null);
        mockMvc.perform(multipart("/api/agents").file(agentPart(request))
                        .file(packageFile("null.zip", zipBytes())))
                .andExpect(status().isBadRequest());
        assertEquals(0, fileCount());
    }

    @Test
    void versionReleaseRejectsInvalidSchemasWithoutChangingCurrentPastOrFiles() throws Exception {
        byte[] original = zipBytes("initial");
        createAgent("schema_versions", packageFile("initial.zip", original));
        Map<String, Object> second = validCreateRequest("schema_versions");
        second.put("version", "1.1.0");
        byte[] current = zipBytes("current");
        mockMvc.perform(release("schema_versions", second, packageFile("current.zip", current)))
                .andExpect(status().isCreated());
        String oldKey = versionRepository.findByAgentIdAndVersion("schema_versions", "1.0.0")
                .orElseThrow().getPackageStorageKey();
        String currentKey = agentRepository.findById("schema_versions").orElseThrow().getPackageStorageKey();

        Map<String, Object> invalid = new LinkedHashMap<>(second);
        invalid.put("version", "1.2.0");
        invalid.put("inputSchema", Map.of("type", "object", "$ref", "external"));
        mockMvc.perform(release("schema_versions", invalid, packageFile("attempt.zip", zipBytes())))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message", containsString("inputSchema")));
        invalid = new LinkedHashMap<>(second);
        invalid.put("version", "1.2.0");
        invalid.put("outputSchema", Map.of("type", "object", "required", List.of("missing")));
        mockMvc.perform(release("schema_versions", invalid, packageFile("attempt.zip", zipBytes())))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.message", containsString("outputSchema.required")));

        assertEquals("1.1.0", agentRepository.findById("schema_versions").orElseThrow().getVersion());
        assertEquals(1, versionRepository.findByAgentId("schema_versions").size());
        assertEquals(currentKey, agentRepository.findById("schema_versions").orElseThrow().getPackageStorageKey());
        assertArrayEquals(original, Files.readAllBytes(STORAGE.resolve(oldKey)));
        assertArrayEquals(current, Files.readAllBytes(STORAGE.resolve(currentKey)));
        assertEquals(2, fileCount());
    }

    @Test
    void previouslyStoredLegacySchemaRemainsReadableWithoutAutomaticRevalidation() throws Exception {
        byte[] original = zipBytes();
        createAgent("old_schema", packageFile("old.zip", original));
        jdbc.update("update agents set input_schema = ?, output_schema = ? where id = ?", "{}", "{}", "old_schema");
        rawMvc.perform(get("/api/agents/old_schema"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.inputSchema").isMap());
        rawMvc.perform(get("/api/agents/old_schema/versions"))
                .andExpect(status().isOk()).andExpect(jsonPath("$[0].version").value("1.0.0"));
        assertArrayEquals(original, rawMvc.perform(get("/api/agents/old_schema/download"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsByteArray());
    }

    private byte[] zipBytesUnchecked() {
        try { return zipBytes("attempt"); }
        catch (IOException exception) { throw new IllegalStateException(exception); }
    }

    private MockMultipartHttpServletRequestBuilder release(String id, Map<String, Object> request,
                                                             MockMultipartFile file) throws Exception {
        return multipart("/api/agents/" + id + "/versions").file(agentPart(request)).file(file);
    }

    private byte[] zipBytes(String content) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(bytes)) {
            zip.putNextEntry(new ZipEntry("agent.txt"));
            zip.write(content.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            zip.closeEntry();
        }
        return bytes.toByteArray();
    }

    private User createLocal(String email, String nickname) {
        return users.saveAndFlush(User.local(email, passwords.encode("test-password-123"), nickname));
    }

    private MockMvc mvcAs(User actor) {
        var authentication = UsernamePasswordAuthenticationToken.authenticated(actor.getId(), null,
                List.of(new SimpleGrantedAuthority("ROLE_" + actor.getRole().name())));
        return MockMvcBuilders.webAppContextSetup(webContext).apply(springSecurity())
                .defaultRequest(get("/").with(csrf()).with(authentication(authentication))).build();
    }

    private void createAgent(String id, MockMultipartFile file) throws Exception {
        mockMvc.perform(register(id, file)).andExpect(status().isCreated());
    }

    private void createConfiguredAgent(String id, String name, String description, String model,
                                       boolean mcp, boolean browser) throws Exception {
        Map<String, Object> request = validCreateRequest(id);
        request.put("agentName", name);
        request.put("description", description);
        request.put("requiredModel", model);
        request.put("mcpSupport", mcp);
        request.put("browserSupport", browser);
        mockMvc.perform(multipart("/api/agents").file(agentPart(request))
                .file(packageFile(id + ".zip", browser ? browserZip(request) : zipBytes())))
                .andExpect(status().isCreated());
    }

    private MockMultipartHttpServletRequestBuilder register(String id, MockMultipartFile file) throws Exception {
        return multipart("/api/agents").file(agentPart(validCreateRequest(id))).file(file);
    }

    private MockMultipartFile agentPart(Map<String, Object> agent) throws Exception {
        return new MockMultipartFile("agent", "", MediaType.APPLICATION_JSON_VALUE,
                objectMapper.writeValueAsBytes(agent));
    }

    private MockMultipartFile packageFile(String name, byte[] bytes) {
        return new MockMultipartFile("file", name, "application/octet-stream", bytes);
    }

    private Map<String, Object> validCreateRequest(String id) {
        Map<String, Object> agent = new LinkedHashMap<>();
        agent.put("id", id);
        agent.put("agentName", "Analysis Agent");
        agent.put("version", "1.0.0");
        agent.put("description", "Analyzes text");
        agent.put("prompt", "Analyze the input text");
        agent.put("inputSchema", Map.of("type", "object", "properties",
                Map.of("text", Map.of("type", "string"))));
        agent.put("outputSchema", Map.of("type", "object", "properties",
                Map.of("summary", Map.of("type", "string"))));
        agent.put("requiredModel", "text-generation");
        agent.put("requiredTools", List.of("file_reader"));
        agent.put("browserSupport", false);
        agent.put("mcpSupport", false);
        return agent;
    }

    private byte[] browserZip(Map<String, Object> agent) throws IOException {
        return browserZipFiles(objectMapper.writeValueAsBytes(browserManifest(agent)),
                objectMapper.writeValueAsBytes(browserWorkflow()));
    }

    private Map<String, Object> browserManifest(Map<String, Object> agent) {
        Map<String, Object> manifest = new LinkedHashMap<>();
        manifest.put("manifestVersion", "1.0");
        manifest.put("agentId", agent.get("id"));
        manifest.put("agentName", agent.get("agentName"));
        manifest.put("version", agent.get("version"));
        manifest.put("runtime", "sequential-json");
        manifest.put("entrypoint", "workflow.json");
        manifest.put("requiredModel", "user-selected");
        manifest.put("requiredTools", agent.get("requiredTools"));
        manifest.put("inputSchema", agent.get("inputSchema"));
        manifest.put("outputSchema", agent.get("outputSchema"));
        return manifest;
    }

    private Map<String, Object> browserWorkflow() {
        return Map.of("workflowVersion", "1.0", "steps", List.of(
                Map.of("id", "analyze", "type", "llm", "prompt", "Analyze text",
                        "variables", Map.of("text", Map.of("ref", "input.text")))),
                "output", Map.of("ref", "steps.analyze.output"));
    }

    private byte[] browserZipFiles(byte[] manifest, byte[] workflow) throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(bytes)) {
            zip.putNextEntry(new ZipEntry("manifest.json"));
            zip.write(manifest);
            zip.closeEntry();
            zip.putNextEntry(new ZipEntry("workflow.json"));
            zip.write(workflow);
            zip.closeEntry();
        }
        return bytes.toByteArray();
    }

    private byte[] zipBytes() throws IOException {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(bytes)) {
            zip.putNextEntry(new ZipEntry("agent.txt"));
            zip.write("test package".getBytes(java.nio.charset.StandardCharsets.UTF_8));
            zip.closeEntry();
        }
        return bytes.toByteArray();
    }

    private byte[] tarGzBytes() throws IOException {
        byte[] header = new byte[512];
        byte[] name = "agent.txt".getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        System.arraycopy(name, 0, header, 0, name.length);
        byte[] magic = "ustar".getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        System.arraycopy(magic, 0, header, 257, magic.length);
        header[156] = '0';
        byte[] size = "00000000004".getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        System.arraycopy(size, 0, header, 124, size.length);
        for (int i = 148; i < 156; i++) header[i] = 32;
        long checksum = 0;
        for (byte value : header) checksum += Byte.toUnsignedInt(value);
        byte[] octal = String.format("%06o\0 ", checksum).getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        System.arraycopy(octal, 0, header, 148, octal.length);
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (GZIPOutputStream gzip = new GZIPOutputStream(bytes)) {
            gzip.write(header);
            gzip.write("test".getBytes(java.nio.charset.StandardCharsets.US_ASCII));
            gzip.write(new byte[1024]);
        }
        return bytes.toByteArray();
    }

    private long fileCount() throws IOException {
        try (var paths = Files.list(STORAGE)) {
            return paths.count();
        }
    }

    private static Path createTestStorage() {
        try {
            return Files.createTempDirectory("agent-packages-test-");
        } catch (IOException exception) {
            throw new IllegalStateException(exception);
        }
    }
}
