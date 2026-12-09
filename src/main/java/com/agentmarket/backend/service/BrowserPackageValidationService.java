package com.agentmarket.backend.service;

import com.agentmarket.backend.dto.AgentCreateRequest;
import com.agentmarket.backend.exception.AgentFileException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.multipart.MultipartFile;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;

@Service
public class BrowserPackageValidationService {
    // Browser Package 1.0은 두 JSON 파일만 허용한다. 기존 업로드 50MB 제한은 그대로 둔다.
    public static final int MAX_JSON_BYTES = 128 * 1024;
    public static final int MAX_ENTRIES = 2;
    public static final int MAX_EXPANSION_RATIO = 200;
    private static final Set<String> FILES = Set.of("manifest.json", "workflow.json");
    private static final Set<String> MANIFEST_FIELDS = Set.of("manifestVersion", "agentId", "agentName",
            "version", "runtime", "entrypoint", "requiredModel", "requiredTools", "inputSchema", "outputSchema");
    private static final Set<String> LLM_FIELDS = Set.of("id", "type", "prompt", "variables");
    private static final Set<String> TOOL_FIELDS = Set.of("id", "type", "tool", "arguments");
    private final ObjectMapper mapper;
    private final AgentSchemaValidationService schemas;

    public BrowserPackageValidationService(ObjectMapper mapper, AgentSchemaValidationService schemas) {
        this.mapper = mapper;
        this.schemas = schemas;
    }

    public void validate(MultipartFile file, AgentCreateRequest agent) {
        if (!Boolean.TRUE.equals(agent.getBrowserSupport())) return;
        if (file == null || file.getOriginalFilename() == null
                || !file.getOriginalFilename().toLowerCase(java.util.Locale.ROOT).endsWith(".zip")) {
            throw invalid("Browser 지원 Agent에는 ZIP Package가 필요합니다.");
        }
        if (file.getSize() <= 0 || file.getSize() > AgentFileStorageService.MAX_FILE_SIZE) {
            throw invalid("Browser ZIP 크기가 올바르지 않습니다.");
        }
        Map<String, Map<String, Object>> documents = readZip(file);
        validateManifest(documents.get("manifest.json"), agent);
        validateWorkflow(documents.get("workflow.json"), agent);
    }

    @SuppressWarnings("unchecked")
    private Map<String, Map<String, Object>> readZip(MultipartFile file) {
        Map<String, Map<String, Object>> documents = new HashMap<>();
        long expanded = 0;
        try (InputStream raw = file.getInputStream(); ZipInputStream zip = new ZipInputStream(raw, StandardCharsets.UTF_8)) {
            ZipEntry entry;
            while ((entry = zip.getNextEntry()) != null) {
                String name = entry.getName();
                // 이름의 완전 일치 검사로 절대 경로, ../, 하위 경로, 디렉터리, 추가 파일을 모두 차단한다.
                if (entry.isDirectory() || !FILES.contains(name) || documents.containsKey(name)
                        || documents.size() >= MAX_ENTRIES) {
                    throw invalid("Browser ZIP에는 루트의 manifest.json과 workflow.json만 한 번씩 들어갈 수 있습니다.");
                }
                ByteArrayOutputStream bytes = new ByteArrayOutputStream();
                byte[] buffer = new byte[8192];
                int count;
                while ((count = zip.read(buffer)) != -1) {
                    if ((long) bytes.size() + count > MAX_JSON_BYTES) {
                        throw invalid("Browser ZIP의 JSON 파일 크기 제한을 초과했습니다.");
                    }
                    bytes.write(buffer, 0, count);
                    expanded += count;
                    if (expanded > (long) file.getSize() * MAX_EXPANSION_RATIO) {
                        throw invalid("Browser ZIP의 압축 해제 비율 제한을 초과했습니다.");
                    }
                }
                zip.closeEntry();
                String json = StandardCharsets.UTF_8.newDecoder()
                        .onMalformedInput(CodingErrorAction.REPORT)
                        .onUnmappableCharacter(CodingErrorAction.REPORT)
                        .decode(ByteBuffer.wrap(bytes.toByteArray())).toString();
                Object parsed = mapper.readValue(json, Object.class);
                if (!(parsed instanceof Map<?, ?> map) || map.keySet().stream().anyMatch(key -> !(key instanceof String))) {
                    throw invalid(name + "은 JSON 객체여야 합니다.");
                }
                documents.put(name, (Map<String, Object>) map);
            }
        } catch (AgentFileException exception) {
            throw exception;
        } catch (CharacterCodingException exception) {
            throw invalid("Browser ZIP JSON은 UTF-8이어야 합니다.");
        } catch (JacksonException exception) {
            throw invalid("Browser ZIP JSON 문법이 올바르지 않습니다.");
        } catch (IOException | IllegalArgumentException exception) {
            throw invalid("Browser ZIP 또는 JSON 형식이 올바르지 않습니다.");
        }
        if (!documents.keySet().equals(FILES)) throw invalid("Browser ZIP 필수 파일이 없습니다.");
        return documents;
    }

    @SuppressWarnings("unchecked")
    private void validateManifest(Map<String, Object> manifest, AgentCreateRequest agent) {
        if (!manifest.keySet().equals(MANIFEST_FIELDS)
                || !"1.0".equals(manifest.get("manifestVersion"))
                || !agent.getId().equals(manifest.get("agentId"))
                || !agent.getAgentName().equals(manifest.get("agentName"))
                || !agent.getVersion().equals(manifest.get("version"))
                || !"sequential-json".equals(manifest.get("runtime"))
                || !"workflow.json".equals(manifest.get("entrypoint"))
                || !"user-selected".equals(manifest.get("requiredModel"))) {
            throw invalid("manifest.json의 규격 또는 Agent 정보가 일치하지 않습니다.");
        }
        Object tools = manifest.get("requiredTools");
        if (!(tools instanceof List<?> list) || list.stream().anyMatch(item -> !(item instanceof String))
                || !list.equals(agent.getRequiredTools() == null ? List.of() : agent.getRequiredTools())) {
            throw invalid("manifest.json의 requiredTools가 Agent와 일치하지 않습니다.");
        }
        if (!(manifest.get("inputSchema") instanceof Map<?, ?> input)
                || !(manifest.get("outputSchema") instanceof Map<?, ?> output)) {
            throw invalid("manifest.json의 Schema는 JSON 객체여야 합니다.");
        }
        schemas.validate((Map<String, Object>) input, (Map<String, Object>) output);
        if (!input.equals(agent.getInputSchema()) || !output.equals(agent.getOutputSchema())) {
            throw invalid("manifest.json의 Schema가 Agent와 일치하지 않습니다.");
        }
    }

    private void validateWorkflow(Map<String, Object> workflow, AgentCreateRequest agent) {
        if (!workflow.keySet().equals(Set.of("workflowVersion", "steps", "output"))
                || !"1.0".equals(workflow.get("workflowVersion"))
                || !(workflow.get("steps") instanceof List<?> steps)
                || steps.isEmpty() || steps.size() > 128) {
            throw invalid("workflow.json의 버전 또는 steps가 올바르지 않습니다.");
        }
        Set<String> completed = new HashSet<>();
        for (Object raw : steps) {
            if (!(raw instanceof Map<?, ?> step) || !(step.get("id") instanceof String id)
                    || !id.matches("[A-Za-z][A-Za-z0-9_-]{0,63}") || !completed.add(id)) {
                throw invalid("Workflow 단계 ID가 올바르지 않거나 중복됐습니다.");
            }
            String type = step.get("type") instanceof String value ? value : "";
            if ("llm".equals(type)) {
                if (!step.keySet().equals(LLM_FIELDS) || !(step.get("prompt") instanceof String prompt)
                        || prompt.isBlank() || !(step.get("variables") instanceof Map<?, ?> variables)) {
                    throw invalid("LLM 단계의 prompt 또는 variables가 올바르지 않습니다.");
                }
                validateValues(variables, completed, id, agent.getInputSchema());
            } else if ("tool".equals(type)) {
                if (!step.keySet().equals(TOOL_FIELDS) || !(step.get("tool") instanceof String tool)
                        || tool.isBlank() || !(step.get("arguments") instanceof Map<?, ?> arguments)
                        || !(agent.getRequiredTools() == null ? List.<String>of() : agent.getRequiredTools()).contains(tool)) {
                    throw invalid("Tool 단계의 tool 또는 arguments가 올바르지 않습니다.");
                }
                validateValues(arguments, completed, id, agent.getInputSchema());
            } else {
                throw invalid("지원하지 않는 Workflow 단계 타입입니다.");
            }
        }
        if (!(workflow.get("output") instanceof Map<?, ?> output) || !output.keySet().equals(Set.of("ref"))
                || !(output.get("ref") instanceof String reference)
                || !reference.matches("steps\\.[A-Za-z][A-Za-z0-9_-]{0,63}\\.output")) {
            throw invalid("Workflow 최종 output 참조가 올바르지 않습니다.");
        }
        String outputId = reference.substring(6, reference.length() - 7);
        if (!completed.contains(outputId)) throw invalid("Workflow 최종 output 단계가 없습니다.");
    }

    private void validateValues(Map<?, ?> values, Set<String> completed, String currentId,
                                Map<String, Object> inputSchema) {
        for (var entry : values.entrySet()) {
            if (!(entry.getKey() instanceof String key) || key.isBlank()) throw invalid("Workflow 입력 이름이 올바르지 않습니다.");
            validateValue(entry.getValue(), completed, currentId, inputSchema, 0);
        }
    }

    private void validateValue(Object value, Set<String> completed, String currentId,
                               Map<String, Object> inputSchema, int depth) {
        if (depth > 32) throw invalid("Workflow 입력 중첩이 너무 깊습니다.");
        if (value instanceof Map<?, ?> map) {
            if (map.containsKey("ref")) {
                if (!map.keySet().equals(Set.of("ref")) || !(map.get("ref") instanceof String reference)) {
                    throw invalid("Workflow ref 형식이 올바르지 않습니다.");
                }
                validateRef(reference, completed, currentId, inputSchema);
            } else {
                for (var item : map.entrySet()) {
                    if (!(item.getKey() instanceof String)) throw invalid("Workflow JSON 키가 올바르지 않습니다.");
                    validateValue(item.getValue(), completed, currentId, inputSchema, depth + 1);
                }
            }
        } else if (value instanceof List<?> list) {
            for (Object item : list) validateValue(item, completed, currentId, inputSchema, depth + 1);
        }
    }

    private void validateRef(String reference, Set<String> completed, String currentId,
                             Map<String, Object> inputSchema) {
        if (reference.startsWith("input.")) {
            String field = reference.substring(6);
            Object properties = inputSchema.get("properties");
            if (!field.matches("[A-Za-z_][A-Za-z0-9_]*")
                    || !(properties instanceof Map<?, ?> fields) || !fields.containsKey(field)) {
                throw invalid("Workflow 입력 참조 대상이 없습니다.");
            }
            return;
        }
        if (!reference.matches("steps\\.[A-Za-z][A-Za-z0-9_-]{0,63}\\.output")) {
            throw invalid("Workflow ref 문법이 올바르지 않습니다.");
        }
        String id = reference.substring(6, reference.length() - 7);
        if (id.equals(currentId) || !completed.contains(id)) {
            throw invalid("Workflow는 이전 단계의 결과만 참조할 수 있습니다.");
        }
    }

    private AgentFileException invalid(String message) { return new AgentFileException(HttpStatus.BAD_REQUEST, message); }
}
