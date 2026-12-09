package com.agentmarket.backend;

import com.agentmarket.backend.exception.InvalidSchemaException;
import com.agentmarket.backend.service.AgentSchemaValidationService;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.ObjectMapper;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class AgentSchemaValidationTests {
    private final AgentSchemaValidationService validator = new AgentSchemaValidationService(new ObjectMapper());
    private static final Map<String, Object> EMPTY_OBJECT = Map.of("type", "object", "properties", Map.of());

    @Test
    void acceptsEverySupportedTypeNestedObjectsArraysAndOptionalProperties() {
        Map<String, Object> nested = Map.of("type", "object", "properties", Map.of(
                "name", Map.of("type", "string"),
                "age", Map.of("type", "integer")), "required", List.of("name"));
        Map<String, Object> schema = Map.of("type", "object", "properties", Map.of(
                "text", Map.of("type", "string"),
                "score", Map.of("type", "number"),
                "count", Map.of("type", "integer"),
                "active", Map.of("type", "boolean"),
                "user", nested,
                "users", Map.of("type", "array", "items", nested),
                "matrix", Map.of("type", "array", "items", Map.of("type", "array",
                        "items", Map.of("type", "number")))), "required", List.of("text", "users"));
        assertDoesNotThrow(() -> validator.validate(schema, EMPTY_OBJECT));
        assertDoesNotThrow(() -> validator.validate(Map.of("type", "object"), EMPTY_OBJECT));
        assertDoesNotThrow(() -> validator.validate(EMPTY_OBJECT, EMPTY_OBJECT));
    }

    @Test
    void rejectsMalformedKeywordsTypesPropertiesRequiredAndItemsWithFieldPath() {
        record Example(Map<String, Object> schema, String path) { }
        List<Example> invalid = List.of(
                new Example(Map.of(), "inputSchema.type"),
                new Example(Map.of("type", "array", "items", Map.of("type", "string")), "inputSchema.type"),
                new Example(Map.of("type", "null"), "inputSchema.type"),
                new Example(Map.of("type", List.of("object", "null")), "inputSchema.type"),
                new Example(Map.of("type", "object", "properties", List.of("name")), "inputSchema.properties"),
                new Example(Map.of("type", "object", "properties", Map.of("name", Map.of())),
                        "inputSchema.properties.name.type"),
                new Example(Map.of("type", "object", "required", "name"), "inputSchema.required"),
                new Example(Map.of("type", "object", "required", List.of(1)), "inputSchema.required"),
                new Example(Map.of("type", "object", "properties", Map.of("name", Map.of("type", "string")),
                        "required", List.of("name", "name")), "inputSchema.required"),
                new Example(Map.of("type", "object", "required", List.of("unknown")), "inputSchema.required"),
                new Example(Map.of("type", "object", "properties", Map.of("items", Map.of("type", "array"))),
                        "inputSchema.properties.items.items"),
                new Example(Map.of("type", "object", "properties", Map.of("items", Map.of("type", "array", "items", "text"))),
                        "inputSchema.properties.items.items"),
                new Example(Map.of("type", "object", "properties", Map.of("name", Map.of("type", "string", "properties", Map.of()))),
                        "inputSchema.properties.name.properties"),
                new Example(Map.of("type", "object", "properties", Map.of("name", Map.of("type", "string", "items", Map.of("type", "string")))),
                        "inputSchema.properties.name.items"),
                new Example(Map.of("type", "object", "$ref", "https://example.com/schema"), "inputSchema.$ref"),
                new Example(Map.of("type", "object", "oneOf", List.of()), "inputSchema.oneOf"));
        for (Example example : invalid) {
            InvalidSchemaException error = assertThrows(InvalidSchemaException.class,
                    () -> validator.validate(example.schema(), EMPTY_OBJECT));
            assertTrue(error.getMessage().startsWith(example.path() + ":"), error.getMessage());
        }
        InvalidSchemaException outputError = assertThrows(InvalidSchemaException.class,
                () -> validator.validate(EMPTY_OBJECT, Map.of("type", "object", "properties", List.of())));
        assertTrue(outputError.getMessage().startsWith("outputSchema.properties:"));
        assertTrue(assertThrows(InvalidSchemaException.class,
                () -> validator.validate(null, EMPTY_OBJECT)).getMessage().startsWith("inputSchema:"));
    }

    @Test
    void rejectsExcessiveDepthNodeCountAndSerializedSize() {
        Map<String, Object> deep = Map.of("type", "string");
        for (int i = 0; i < AgentSchemaValidationService.MAX_DEPTH; i++) {
            deep = Map.of("type", "array", "items", deep);
        }
        Map<String, Object> deepRoot = Map.of("type", "object", "properties", Map.of("deep", deep));
        assertThrows(InvalidSchemaException.class, () -> validator.validate(deepRoot, EMPTY_OBJECT));

        Map<String, Object> manyFields = new LinkedHashMap<>();
        for (int i = 0; i <= AgentSchemaValidationService.MAX_NODES; i++) {
            manyFields.put("field" + i, Map.of("type", "string"));
        }
        assertThrows(InvalidSchemaException.class, () -> validator.validate(
                Map.of("type", "object", "properties", manyFields), EMPTY_OBJECT));

        String longName = "x".repeat(AgentSchemaValidationService.MAX_BYTES);
        assertThrows(InvalidSchemaException.class, () -> validator.validate(
                Map.of("type", "object", "properties", Map.of(longName, Map.of("type", "string"))), EMPTY_OBJECT));
    }
}
