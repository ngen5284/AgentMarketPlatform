package com.agentmarket.backend.service;

import com.agentmarket.backend.exception.InvalidSchemaException;
import org.springframework.stereotype.Service;
import tools.jackson.databind.ObjectMapper;

import java.util.HashSet;
import java.util.Map;
import java.util.Set;

@Service
public class AgentSchemaValidationService {
    private static final Set<String> TYPES = Set.of("string", "number", "integer", "boolean", "array", "object");
    private static final Set<String> KEYWORDS = Set.of("type", "properties", "required", "items");
    public static final int MAX_DEPTH = 32;
    public static final int MAX_NODES = 1024;
    public static final int MAX_BYTES = 64 * 1024;
    private final ObjectMapper mapper;

    public AgentSchemaValidationService(ObjectMapper mapper) {
        this.mapper = mapper;
    }

    public void validate(Map<String, Object> input, Map<String, Object> output) {
        validateOne(input, "inputSchema");
        validateOne(output, "outputSchema");
    }

    private void validateOne(Map<String, Object> schema, String root) {
        if (schema == null) throw invalid(root, "스키마 객체가 필요합니다.");
        int[] nodes = {0};
        validateNode(schema, root, 1, nodes, true);
        try {
            if (mapper.writeValueAsBytes(schema).length > MAX_BYTES) {
                throw invalid(root, "스키마 크기는 64KB를 초과할 수 없습니다.");
            }
        } catch (InvalidSchemaException exception) {
            throw exception;
        } catch (Exception exception) {
            throw invalid(root, "JSON으로 변환할 수 없습니다.");
        }
    }

    private void validateNode(Object raw, String path, int depth, int[] nodes, boolean root) {
        if (depth > MAX_DEPTH) throw invalid(path, "스키마 중첩 깊이는 32단계를 초과할 수 없습니다.");
        if (++nodes[0] > MAX_NODES) throw invalid(path, "스키마 노드 수는 1024개를 초과할 수 없습니다.");
        if (!(raw instanceof Map<?, ?> schema)) throw invalid(path, "스키마는 JSON 객체여야 합니다.");
        for (Object key : schema.keySet()) {
            if (!(key instanceof String name) || !KEYWORDS.contains(name)) {
                String location = key instanceof String name && name.length() <= 80 ? path + "." + name : path;
                throw invalid(location, "지원하지 않는 키워드가 있습니다.");
            }
        }
        Object typeValue = schema.get("type");
        if (!(typeValue instanceof String type) || !TYPES.contains(type)) {
            throw invalid(path + ".type", "지원하는 단일 자료형이 필요합니다.");
        }
        if (root && !"object".equals(type)) {
            throw invalid(path + ".type", "최상위 자료형은 object여야 합니다.");
        }

        if (schema.containsKey("properties") && !"object".equals(type)) {
            throw invalid(path + ".properties", "properties는 object 타입에서만 사용할 수 있습니다.");
        }
        if (schema.containsKey("required") && !"object".equals(type)) {
            throw invalid(path + ".required", "required는 object 타입에서만 사용할 수 있습니다.");
        }
        if (schema.containsKey("items") && !"array".equals(type)) {
            throw invalid(path + ".items", "items는 array 타입에서만 사용할 수 있습니다.");
        }

        Map<?, ?> properties = Map.of();
        if (schema.containsKey("properties")) {
            if (!(schema.get("properties") instanceof Map<?, ?> fields)) {
                throw invalid(path + ".properties", "properties는 JSON 객체여야 합니다.");
            }
            if (fields.size() > MAX_NODES) throw invalid(path + ".properties", "필드 수가 너무 많습니다.");
            properties = fields;
            for (var entry : fields.entrySet()) {
                if (!(entry.getKey() instanceof String field) || field.isBlank()) {
                    throw invalid(path + ".properties", "필드 이름은 비어 있지 않은 문자열이어야 합니다.");
                }
                validateNode(entry.getValue(), path + ".properties." + field, depth + 1, nodes, false);
            }
        }

        if (schema.containsKey("required")) {
            if (!(schema.get("required") instanceof java.util.List<?> required)) {
                throw invalid(path + ".required", "required는 필드 이름 배열이어야 합니다.");
            }
            if (required.size() > MAX_NODES) throw invalid(path + ".required", "필드 수가 너무 많습니다.");
            Set<String> seen = new HashSet<>();
            for (Object item : required) {
                if (!(item instanceof String field) || field.isBlank()) {
                    throw invalid(path + ".required", "required의 원소는 비어 있지 않은 문자열이어야 합니다.");
                }
                if (!seen.add(field)) throw invalid(path + ".required", "중복된 필드 이름이 있습니다.");
                if (!properties.containsKey(field)) {
                    throw invalid(path + ".required", "required에 지정한 필드를 properties에서 찾을 수 없습니다.");
                }
            }
        }

        if ("array".equals(type)) {
            if (!schema.containsKey("items")) throw invalid(path + ".items", "array 타입에는 items가 필요합니다.");
            validateNode(schema.get("items"), path + ".items", depth + 1, nodes, false);
        }
    }

    private InvalidSchemaException invalid(String path, String message) {
        return new InvalidSchemaException(path + ": " + message);
    }
}
