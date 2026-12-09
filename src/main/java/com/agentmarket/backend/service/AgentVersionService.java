package com.agentmarket.backend.service;

import com.agentmarket.backend.dto.AgentCreateRequest;
import com.agentmarket.backend.dto.AgentResponse;
import com.agentmarket.backend.dto.AgentVersionDetailResponse;
import com.agentmarket.backend.dto.AgentVersionSummaryResponse;
import com.agentmarket.backend.entity.Agent;
import com.agentmarket.backend.entity.AgentVersion;
import com.agentmarket.backend.entity.AuthProvider;
import com.agentmarket.backend.entity.User;
import com.agentmarket.backend.entity.UserRole;
import com.agentmarket.backend.exception.AccountAuthException;
import com.agentmarket.backend.exception.AgentFileException;
import com.agentmarket.backend.exception.AgentNotFoundException;
import com.agentmarket.backend.exception.AgentVersionConflictException;
import com.agentmarket.backend.exception.AgentVersionNotFoundException;
import com.agentmarket.backend.repository.AgentRepository;
import com.agentmarket.backend.repository.AgentVersionRepository;
import com.agentmarket.backend.repository.UserRepository;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.multipart.MultipartFile;

import java.io.IOException;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Locale;

@Service
public class AgentVersionService {
    private static final Logger log = LoggerFactory.getLogger(AgentVersionService.class);
    private final AgentRepository agents;
    private final AgentVersionRepository versions;
    private final UserRepository users;
    private final AgentService agentService;
    private final AgentFileStorageService files;
    private final AgentSchemaValidationService schemaValidation;
    private final BrowserPackageValidationService browserPackages;
    private final AgentAccessPolicy access;

    public AgentVersionService(AgentRepository agents, AgentVersionRepository versions, UserRepository users,
                               AgentService agentService, AgentFileStorageService files,
                               AgentSchemaValidationService schemaValidation, BrowserPackageValidationService browserPackages,
                               AgentAccessPolicy access) {
        this.agents = agents;
        this.versions = versions;
        this.users = users;
        this.agentService = agentService;
        this.files = files;
        this.schemaValidation = schemaValidation;
        this.browserPackages = browserPackages;
        this.access = access;
    }

    @Transactional
    public AgentResponse release(String id, AgentCreateRequest request, MultipartFile file, Long actorId) {
        access.requireUserForUpdate(actorId);
        // Agent 행 잠금을 파일 저장보다 먼저 잡아 동일 Agent의 배포·수정·삭제를 직렬화한다.
        Agent agent = agents.findByIdForUpdate(id).orElseThrow(() -> new AgentNotFoundException(id));
        requireOwnerOrAdmin(agent, actorId);
        if (!id.equals(request.getId())) {
            throw new AgentFileException(HttpStatus.BAD_REQUEST, "요청 ID가 Agent ID와 일치하지 않습니다.");
        }
        var next = AgentVersionNumber.parseRequested(request.getVersion());
        var current = AgentVersionNumber.parseStored(agent.getVersion());
        if (AgentVersionNumber.compare(next, current) <= 0
                || versions.existsByAgentIdAndVersion(id, request.getVersion())) {
            throw new AgentVersionConflictException("현재 버전보다 높은 새 버전만 배포할 수 있습니다.");
        }
        schemaValidation.validate(request.getInputSchema(), request.getOutputSchema());
        browserPackages.validate(file, request);

        AgentFileStorageService.StoredFile stored = files.store(file);
        // 파일 시스템은 DB 트랜잭션 대상이 아니므로 롤백 시 새 파일만 제거한다.
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCompletion(int status) {
                if (status != STATUS_COMMITTED) {
                    try {
                        files.delete(stored.key());
                    } catch (IOException | RuntimeException exception) {
                        log.error("배포 실패 파일 정리에 실패했습니다. storageKey={}", stored.key(), exception);
                    }
                }
            }
        });

        LocalDateTime now = LocalDateTime.now();
        versions.saveAndFlush(AgentVersion.snapshot(agent, now));
        agentService.applyCreateRequest(agent, request);
        agent.setReleaseDetails(request.getAgentName(), request.getDescription(), now);
        agent.setPackageStorageKey(stored.key());
        agent.setPackageFileName(stored.originalName());
        agent.setPackageFileSize(stored.size());
        agents.saveAndFlush(agent);
        return agentService.getAgent(id, actorId);
    }

    @Transactional(readOnly = true)
    public List<AgentVersionSummaryResponse> list(String id, Long actorId) {
        Agent agent = access.requireVisible(findAgent(id), actorId);
        var result = new java.util.ArrayList<AgentVersionSummaryResponse>();
        result.add(new AgentVersionSummaryResponse(agent.getVersion(), true, agent.getReleasedAt(),
                agent.getPackageFileName(), agent.getPackageFileSize()));
        for (AgentVersion version : versions.findByAgentId(id)) {
            result.add(new AgentVersionSummaryResponse(version.getVersion(), false, version.getReleasedAt(),
                    version.getPackageFileName(), version.getPackageFileSize()));
        }
        result.sort((left, right) -> AgentVersionNumber.compare(
                AgentVersionNumber.parseStored(right.version()), AgentVersionNumber.parseStored(left.version())));
        return result;
    }

    @Transactional(readOnly = true)
    public AgentVersionDetailResponse detail(String id, String version, Long actorId) {
        Agent agent = access.requireVisible(findAgent(id), actorId);
        if (agent.getVersion().equals(version)) {
            return new AgentVersionDetailResponse(id, agent.getReleaseAgentName(), version, true,
                    agent.getReleaseDescription(), agent.getPrompt(), agentService.fromJson(agent.getInputSchema()),
                    agentService.fromJson(agent.getOutputSchema()), agent.getRequiredModel(),
                    List.copyOf(agent.getRequiredTools()), agent.isBrowserSupport(), agent.isMcpSupport(),
                    agent.getPackageFileName(), agent.getPackageFileSize(), agent.getReleasedAt());
        }
        AgentVersion archived = versions.findByAgentIdAndVersion(id, version)
                .orElseThrow(AgentVersionNotFoundException::new);
        return new AgentVersionDetailResponse(id, archived.getAgentName(), version, false,
                archived.getDescription(), archived.getPrompt(), agentService.fromJson(archived.getInputSchema()),
                agentService.fromJson(archived.getOutputSchema()), archived.getRequiredModel(),
                List.copyOf(archived.getRequiredTools()), archived.isBrowserSupport(), archived.isMcpSupport(),
                archived.getPackageFileName(), archived.getPackageFileSize(), archived.getReleasedAt());
    }

    @Transactional(readOnly = true)
    public AgentService.DownloadedPackage download(String id, String version, Long actorId) {
        Agent agent = access.requireVisible(findAgent(id), actorId);
        if (agent.getVersion().equals(version)) {
            return packageOf(agent.getPackageStorageKey(), agent.getPackageFileName(), agent.getPackageFileSize());
        }
        AgentVersion archived = versions.findByAgentIdAndVersion(id, version)
                .orElseThrow(AgentVersionNotFoundException::new);
        return packageOf(archived.getPackageStorageKey(), archived.getPackageFileName(), archived.getPackageFileSize());
    }

    private AgentService.DownloadedPackage packageOf(String key, String name, Long size) {
        if (key == null || name == null || size == null) {
            throw new AgentFileException(HttpStatus.NOT_FOUND, "다운로드할 Agent 파일 정보가 없습니다.");
        }
        Resource resource = files.load(key);
        String contentType = name.toLowerCase(Locale.ROOT).endsWith(".zip") ? "application/zip" : "application/gzip";
        return new AgentService.DownloadedPackage(resource, name, size, contentType);
    }

    private Agent findAgent(String id) {
        return agents.findById(id).orElseThrow(() -> new AgentNotFoundException(id));
    }

    private void requireOwnerOrAdmin(Agent agent, Long actorId) {
        User actor = actorId == null ? null : users.findById(actorId).orElse(null);
        if (actor == null) throw new AccountAuthException(HttpStatus.UNAUTHORIZED, "인증이 필요합니다.");
        if (actor.getProvider() != AuthProvider.LOCAL && actor.getProvider() != AuthProvider.GOOGLE) {
            throw new AccountAuthException(HttpStatus.FORBIDDEN, "시스템 계정은 Agent API를 사용할 수 없습니다.");
        }
        if (agent.getOwner() == null) {
            throw new AccountAuthException(HttpStatus.SERVICE_UNAVAILABLE, "Agent 소유권 이전이 완료되지 않았습니다.");
        }
        if (actor.getRole() != UserRole.ADMIN && !agent.getOwner().getId().equals(actor.getId())) {
            throw new AccountAuthException(HttpStatus.FORBIDDEN, "Agent 배포 권한이 없습니다.");
        }
    }

}
