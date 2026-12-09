// Agent 등록, 조회, 수정, 삭제와 원본 파일 관리를 처리하는 Service 클래스
package com.agentmarket.backend.service;

import com.agentmarket.backend.dto.AgentCreateRequest; // Agent 등록 요청 데이터를 받기 위해 사용
import com.agentmarket.backend.dto.AgentResponse; // Agent의 전체 상세 정보를 반환하기 위해 사용
import com.agentmarket.backend.dto.AgentSummaryResponse; // Agent 목록에 필요한 요약 정보를 반환하기 위해 사용
import com.agentmarket.backend.dto.AgentUpdateRequest; // Agent 수정 요청 데이터를 받기 위해 사용
import com.agentmarket.backend.entity.Agent; // 비즈니스 로직에서 DB 저장 대상 Agent를 다루기 위해 사용
import com.agentmarket.backend.entity.User;
import com.agentmarket.backend.entity.AuthProvider;
import com.agentmarket.backend.entity.UserRole;
import com.agentmarket.backend.entity.AgentVisibility;
import com.agentmarket.backend.exception.AccountAuthException;
import com.agentmarket.backend.exception.AgentNotFoundException; // 요청한 Agent가 없을 때 사용
import com.agentmarket.backend.exception.DuplicateAgentIdException; // 중복 ID 등록 시도를 알리기 위해 사용
import com.agentmarket.backend.exception.InvalidSchemaException; // 요청 Schema를 JSON으로 변환할 수 없을 때 사용
import com.agentmarket.backend.exception.AgentFileException;
import com.agentmarket.backend.exception.AgentVersionConflictException;
import com.agentmarket.backend.exception.AgentSearchException;
import com.agentmarket.backend.repository.AgentRepository; // Agent 데이터를 DB에 저장하고 조회하기 위해 사용
import com.agentmarket.backend.repository.AgentVersionRepository;
import com.agentmarket.backend.repository.UserRepository;
import org.springframework.dao.DataIntegrityViolationException; // DB 저장 제약 오류를 처리하기 위해 사용
import org.springframework.stereotype.Service; // 이 클래스를 Spring Service Bean으로 등록하기 위해 사용
import org.springframework.transaction.annotation.Transactional; // 메서드의 DB 작업 범위와 읽기 전용 여부를 지정하기 위해 사용
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.web.multipart.MultipartFile;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import tools.jackson.databind.ObjectMapper; // Schema와 Package 데이터를 JSON으로 변환하기 위해 사용

import java.util.ArrayList; // null인 Tool 목록을 안전한 빈 목록으로 변환하기 위해 사용
import java.util.List; // 여러 Agent 또는 Tool을 목록 형태로 처리하기 위해 사용
import java.util.Map; // JSON Object 형태의 Schema 데이터를 표현하기 위해 사용
import java.io.IOException;
import java.time.LocalDateTime;
import java.util.Objects;
import java.util.Comparator;
import java.util.Locale;

@Service // Controller에서 주입받아 사용할 비즈니스 로직 Bean으로 등록
public class AgentService { // Agent 관리 기능과 Entity·DTO 변환을 담당하는 Service 클래스

    private static final Logger log = LoggerFactory.getLogger(AgentService.class);

    private final AgentRepository agentRepository; // Agent Entity의 DB 저장과 조회를 담당
    private final AgentVersionRepository versionRepository;
    private final UserRepository users;
    private final ObjectMapper objectMapper; // Schema Map과 DB의 JSON 문자열 간 변환을 담당
    private final AgentFileStorageService fileStorage;
    private final AgentSchemaValidationService schemaValidation;
    private final BrowserPackageValidationService browserPackages;
    private final AgentAccessPolicy access;

    // DB 접근 객체와 JSON 변환 객체를 생성자를 통해 주입받아 필드에 저장
    public AgentService(AgentRepository agentRepository, AgentVersionRepository versionRepository, UserRepository users,
                        ObjectMapper objectMapper, AgentFileStorageService fileStorage,
                        AgentSchemaValidationService schemaValidation, BrowserPackageValidationService browserPackages,
                        AgentAccessPolicy access) {
        this.agentRepository = agentRepository;
        this.versionRepository = versionRepository;
        this.users = users;
        this.objectMapper = objectMapper;
        this.fileStorage = fileStorage;
        this.schemaValidation = schemaValidation;
        this.browserPackages = browserPackages;
        this.access = access;
    }

    // 새로운 Agent를 등록한다.
    // 등록 전 동일한 ID가 존재하는지 검사하고 요청 DTO를 Entity로 옮겨 DB에 저장한다.
    @Transactional
    public AgentResponse createAgent(AgentCreateRequest request, MultipartFile file, Long actorId) {
        User owner = access.requireUserForUpdate(actorId);
        AgentVersionNumber.parseRequested(request.getVersion());
        // Connector의 고정 Tool 이름은 동적 Agent Tool ID로 사용할 수 없다.
        if (List.of("list_agents", "refresh_agents").contains(request.getId().toLowerCase(Locale.ROOT))) {
            throw new AgentFileException(HttpStatus.BAD_REQUEST, "예약된 MCP Tool 이름은 Agent ID로 사용할 수 없습니다.");
        }
        // 애플리케이션 단계에서 동일 ID가 이미 등록되어 있는지 먼저 확인
        if (agentRepository.existsById(request.getId())) {
            throw new DuplicateAgentIdException(request.getId());
        }
        schemaValidation.validate(request.getInputSchema(), request.getOutputSchema());
        browserPackages.validate(file, request);

        // 등록 요청의 고유 ID로 Entity를 만들고 나머지 요청 값을 적용
        Agent agent = new Agent(request.getId());
        agent.assignOwner(owner);
        applyCreateRequest(agent, request);

        // 파일 저장은 DB 트랜잭션에 포함되지 않으므로 롤백 시 별도로 제거한다.
        AgentFileStorageService.StoredFile stored = fileStorage.store(file);
        agent.setPackageStorageKey(stored.key());
        agent.setPackageFileName(stored.originalName());
        agent.setPackageFileSize(stored.size());
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCompletion(int status) {
                if (status != STATUS_COMMITTED) {
                    deleteFileWithLog(stored.key());
                }
            }
        });

        try {
            // Entity를 저장하고 변경 내용을 즉시 flush하여 DB에 반영한 뒤 상세 응답으로 변환
            Agent savedAgent = agentRepository.saveAndFlush(agent);
            return toResponse(savedAgent);
        } catch (DataIntegrityViolationException exception) {
            // DB 제약 오류 전체를 중복 ID로 오인하지 않고 서버 저장 실패로 처리한다.
            throw new IllegalStateException("Agent 정보 저장에 실패했습니다.", exception);
        }
    }

    // keyword가 없으면 전체 Agent를 조회하고, 있으면 이름 또는 설명에서 검색한다.
    // 조회된 Entity 목록은 화면에 필요한 요약 응답 목록으로 변환한다.
    @Transactional(readOnly = true)
    public List<AgentSummaryResponse> getAgents(String keyword, String requiredModel,
                                                Boolean mcpSupport, Boolean browserSupport, String sort, Long actorId) {
        String order = sort == null || sort.isBlank() ? "latest" : sort.trim();
        Comparator<Agent> comparator = switch (order) {
            case "latest" -> Comparator.comparing(Agent::getReleasedAt,
                    Comparator.nullsLast(Comparator.reverseOrder())).thenComparing(Agent::getId);
            case "name" -> Comparator.comparing((Agent agent) -> agent.getAgentName().toLowerCase(Locale.ROOT))
                    .thenComparing(Agent::getId);
            case "popular" -> Comparator.comparingLong(Agent::getDownloadCount).reversed()
                    .thenComparing(Agent::getId);
            default -> throw new AgentSearchException();
        };
        String normalizedKeyword = normalizeFilter(keyword);
        String normalizedModel = normalizeFilter(requiredModel);
        // 조건은 바인딩된 JPQL로 적용하고 정렬에는 항상 Agent ID 보조 기준을 둔다.
        List<Agent> agents = agentRepository.findFiltered(normalizedKeyword, normalizedModel,
                mcpSupport, browserSupport);
        return agents.stream()
                .filter(agent -> access.canView(agent, actorId))
                .sorted(comparator)
                .map(this::toSummaryResponse)
                .toList();
    }

    private String normalizeFilter(String value) {
        return value == null || value.isBlank() ? null : value.trim().toLowerCase(Locale.ROOT);
    }

    @Transactional(readOnly = true)
    public List<AgentSummaryResponse> getMyAgents(Long actorId) {
        User actor = currentUser(actorId);
        return agentRepository.findOwnedBy(actor.getId()).stream()
                .map(this::toSummaryResponse).toList();
    }

    // 고유 ID로 Agent를 조회하고 전체 상세 응답으로 변환한다.
    // 존재하지 않으면 findAgent에서 AgentNotFoundException이 발생한다.
    @Transactional(readOnly = true)
    public AgentResponse getAgent(String id, Long actorId) {
        return toResponse(access.requireVisible(findAgent(id), actorId));
    }

    // MCP 사용을 지원하는 Agent만 조회하여 요약 응답 목록으로 변환한다.
    @Transactional(readOnly = true)
    public List<AgentSummaryResponse> getMcpSupportedAgents(Long actorId) {
        return agentRepository.findByMcpSupportTrue().stream()
                .filter(agent -> access.canView(agent, actorId))
                .map(this::toSummaryResponse)
                .toList();
    }

    // 기존 Agent를 조회한 뒤 수정 요청의 값으로 변경하여 DB에 반영한다.
    // URL로 받은 고유 ID는 변경하지 않고 나머지 관리 정보만 수정한다.
    @Transactional
    public AgentResponse updateAgent(String id, AgentUpdateRequest request, Long actorId) {
        access.requireUserForUpdate(actorId);
        Agent agent = findAgentForUpdate(id);
        requireOwnerOrAdmin(agent, actorId);
        // 업로드된 원본 파일은 그대로이므로 기존 DB 버전과 다른 요청을 저장 전에 거부한다.
        if (!agent.getVersion().equals(request.getVersion())) {
            throw new AgentVersionConflictException();
        }
        // 배포된 실행 설정과 파일은 현재 버전에서도 불변이다. 표시용 이름·설명만 수정한다.
        if (!Objects.equals(agent.getPrompt(), request.getPrompt())
                || !fromJson(agent.getInputSchema()).equals(request.getInputSchema())
                || !fromJson(agent.getOutputSchema()).equals(request.getOutputSchema())
                || !Objects.equals(agent.getRequiredModel(), request.getRequiredModel())
                || !agent.getRequiredTools().equals(emptyIfNull(request.getRequiredTools()))
                || agent.isBrowserSupport() != request.getBrowserSupport()
                || agent.isMcpSupport() != request.getMcpSupport()) {
            throw new AgentVersionConflictException("배포된 버전의 실행 설정은 일반 수정 API에서 변경할 수 없습니다. 새 버전을 배포해 주세요.");
        }
        agent.setAgentName(request.getAgentName());
        agent.setDescription(request.getDescription());

        // 변경 내용을 즉시 flush하여 DB에 SQL 반영을 수행한 뒤 상세 응답으로 변환
        Agent updatedAgent = agentRepository.saveAndFlush(agent);
        return toResponse(updatedAgent);
    }

    @Transactional
    public AgentResponse changeVisibility(String id, AgentVisibility visibility, Long actorId) {
        access.requireAdminForUpdate(actorId);
        Agent agent = findAgentForUpdate(id);
        // 공개 범위만 변경한다. 버전, 소유권, 저장 키와 다운로드 수는 그대로 둔다.
        agent.changeVisibility(visibility);
        return toResponse(agentRepository.saveAndFlush(agent));
    }

    // 고유 ID로 Agent를 확인한 뒤 DB에서 삭제한다.
    @Transactional
    public void deleteAgent(String id, Long actorId) {
        access.requireUserForUpdate(actorId);
        Agent agent = findAgentForUpdate(id);
        requireOwnerOrAdmin(agent, actorId);
        List<String> storageKeys = new ArrayList<>();
        if (agent.getPackageStorageKey() != null) storageKeys.add(agent.getPackageStorageKey());
        var archived = versionRepository.findByAgentId(id);
        archived.stream().map(version -> version.getPackageStorageKey()).filter(Objects::nonNull)
                .forEach(storageKeys::add);
        versionRepository.deleteAll(archived);
        agentRepository.delete(agent);
        // DB 커밋 이후에만 현재 및 과거 파일을 정리한다. 실패한 키는 로그에 남긴다.
        if (!storageKeys.isEmpty()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    storageKeys.forEach(AgentService.this::deleteFileWithLog);
                }
            });
        }
    }

    // 업로드 당시 저장한 원본 파일을 조회한다.
    @Transactional(readOnly = true)
    public DownloadedPackage getAgentPackage(String id, Long actorId) {
        Agent agent = access.requireVisible(findAgent(id), actorId);
        if (agent.getPackageStorageKey() == null || agent.getPackageFileName() == null
                || agent.getPackageFileSize() == null) {
            throw new AgentFileException(HttpStatus.NOT_FOUND, "다운로드할 Agent 파일 정보가 없습니다.");
        }
        Resource resource = fileStorage.load(agent.getPackageStorageKey());
        String contentType = agent.getPackageFileName().toLowerCase(java.util.Locale.ROOT).endsWith(".zip")
                ? "application/zip" : "application/gzip";
        return new DownloadedPackage(resource, agent.getPackageFileName(), agent.getPackageFileSize(), contentType);
    }

    private void deleteFileWithLog(String key) {
        try {
            fileStorage.delete(key);
        } catch (IOException | RuntimeException exception) {
            log.error("Agent 파일 정리에 실패했습니다. storageKey={}", key, exception);
        }
    }

    public record DownloadedPackage(Resource resource, String fileName, long size, String contentType) {}

    // 공통 ID 조회를 수행하고 Agent가 없으면 404 처리에 사용할 예외를 발생시킨다.
    private Agent findAgent(String id) {
        return agentRepository.findById(id)
                .orElseThrow(() -> new AgentNotFoundException(id));
    }

    private Agent findAgentForUpdate(String id) {
        return agentRepository.findByIdForUpdate(id).orElseThrow(() -> new AgentNotFoundException(id));
    }

    private User currentUser(Long actorId) {
        User actor = actorId == null ? null : users.findById(actorId).orElse(null);
        if (actor == null) {
            throw new AccountAuthException(HttpStatus.UNAUTHORIZED, "인증이 필요합니다.");
        }
        if (actor.getProvider() != AuthProvider.LOCAL && actor.getProvider() != AuthProvider.GOOGLE) {
            throw new AccountAuthException(HttpStatus.FORBIDDEN, "시스템 계정은 Agent API를 사용할 수 없습니다.");
        }
        return actor;
    }

    private void requireOwnerOrAdmin(Agent agent, Long actorId) {
        User actor = currentUser(actorId);
        if (agent.getOwner() == null) {
            throw new AccountAuthException(HttpStatus.SERVICE_UNAVAILABLE,
                    "Agent 소유권 이전이 완료되지 않았습니다.");
        }
        if (actor.getRole() != UserRole.ADMIN
                && !agent.getOwner().getId().equals(actor.getId())) {
            throw new AccountAuthException(HttpStatus.FORBIDDEN, "Agent 수정 또는 삭제 권한이 없습니다.");
        }
    }

    // 등록 요청 DTO의 값을 새 Entity에 옮기고 Schema는 DB 저장용 JSON 문자열로 변환한다.
    // 작성자 입력 필드가 없으므로 기본 작성자명을 설정한다.
    void applyCreateRequest(Agent agent, AgentCreateRequest request) {
        agent.setAgentName(request.getAgentName());
        agent.setVersion(request.getVersion());
        agent.setDescription(request.getDescription());
        agent.setReleaseDetails(request.getAgentName(), request.getDescription(), LocalDateTime.now());
        agent.setPrompt(request.getPrompt());
        agent.setInputSchema(toJson(request.getInputSchema()));
        agent.setOutputSchema(toJson(request.getOutputSchema()));
        agent.setRequiredModel(request.getRequiredModel());
        agent.setRequiredTools(emptyIfNull(request.getRequiredTools()));
        agent.setBrowserSupport(request.getBrowserSupport());
        agent.setMcpSupport(request.getMcpSupport());
        agent.setAuthor(agent.getOwner().getNickname());
    }

    // Agent Entity의 모든 필드를 상세 조회용 DTO로 변환한다.
    // DB에 문자열로 저장된 Schema JSON은 API 응답용 Map으로 복원한다.
    private AgentResponse toResponse(Agent agent) {
        return new AgentResponse(
                agent.getId(),
                agent.getAgentName(),
                agent.getVersion(),
                agent.getDescription(),
                agent.getPrompt(),
                fromJson(agent.getInputSchema()),
                fromJson(agent.getOutputSchema()),
                agent.getRequiredModel(),
                List.copyOf(agent.getRequiredTools()),
                agent.isBrowserSupport(),
                agent.isMcpSupport(),
                authorOf(agent),
                agent.getCreatedAt(),
                agent.getUpdatedAt(),
                agent.getDownloadCount(),
                agent.getVisibility()
        );
    }

    // 목록과 검색 결과에 필요한 핵심 필드만 요약 응답 DTO로 변환한다.
    private AgentSummaryResponse toSummaryResponse(Agent agent) {
        return new AgentSummaryResponse(
                agent.getId(),
                agent.getAgentName(),
                agent.getVersion(),
                agent.getDescription(),
                agent.isBrowserSupport(),
                agent.isMcpSupport(),
                authorOf(agent),
                agent.getUpdatedAt(),
                agent.getDownloadCount(),
                agent.getVisibility()
        );
    }

    private String authorOf(Agent agent) {
        return agent.getOwner() == null ? agent.getAuthor() : agent.getOwner().getNickname();
    }

    // Tool 목록이 null이면 빈 목록을 반환하고, 값이 있으면 복사본을 만들어 반환한다.
    private List<String> emptyIfNull(List<String> requiredTools) {
        return requiredTools == null ? new ArrayList<>() : new ArrayList<>(requiredTools);
    }

    // 요청 DTO의 Schema Map을 DB에 저장할 JSON 문자열로 변환한다.
    // 직렬화할 수 없는 값이 포함되면 InvalidSchemaException으로 변환한다.
    private String toJson(Map<String, Object> schema) {
        try {
            return objectMapper.writeValueAsString(schema);
        } catch (Exception exception) {
            throw new InvalidSchemaException("Schema를 JSON으로 변환할 수 없습니다.", exception);
        }
    }

    // DB에 문자열로 저장된 Schema JSON을 API 응답용 Map으로 변환한다.
    @SuppressWarnings("unchecked")
    Map<String, Object> fromJson(String schemaJson) {
        try {
            return objectMapper.readValue(schemaJson, Map.class);
        } catch (Exception exception) {
            throw new IllegalStateException("저장된 Schema JSON을 읽을 수 없습니다.", exception);
        }
    }
}
