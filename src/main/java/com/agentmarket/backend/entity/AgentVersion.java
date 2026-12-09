package com.agentmarket.backend.entity;

import jakarta.persistence.CollectionTable;
import jakarta.persistence.Column;
import jakarta.persistence.ElementCollection;
import jakarta.persistence.Entity;
import jakarta.persistence.FetchType;
import jakarta.persistence.ForeignKey;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.OrderColumn;
import jakarta.persistence.Table;
import jakarta.persistence.UniqueConstraint;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;

@Entity
@Table(name = "agent_versions",
        uniqueConstraints = @UniqueConstraint(name = "uk_agent_versions_agent_version", columnNames = {"agent_id", "version"}),
        indexes = @Index(name = "idx_agent_versions_agent", columnList = "agent_id"))
public class AgentVersion {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @ManyToOne(fetch = FetchType.LAZY, optional = false)
    @JoinColumn(name = "agent_id", nullable = false, foreignKey = @ForeignKey(name = "fk_agent_versions_agent"))
    private Agent agent;

    @Column(nullable = false, length = 50, updatable = false)
    private String version;

    @Column(name = "agent_name", nullable = false, length = 200, updatable = false)
    private String agentName;

    @Column(nullable = false, columnDefinition = "TEXT", updatable = false)
    private String description;

    @Column(nullable = false, columnDefinition = "TEXT", updatable = false)
    private String prompt;

    @Column(name = "input_schema", nullable = false, columnDefinition = "TEXT", updatable = false)
    private String inputSchema;

    @Column(name = "output_schema", nullable = false, columnDefinition = "TEXT", updatable = false)
    private String outputSchema;

    @Column(name = "required_model", length = 200, updatable = false)
    private String requiredModel;

    @ElementCollection(fetch = FetchType.LAZY)
    @CollectionTable(name = "agent_version_required_tools", joinColumns = @JoinColumn(name = "agent_version_id"))
    @OrderColumn(name = "tool_order")
    @Column(name = "tool_name", nullable = false, length = 200)
    private List<String> requiredTools = new ArrayList<>();

    @Column(name = "browser_support", nullable = false, updatable = false)
    private boolean browserSupport;

    @Column(name = "mcp_support", nullable = false, updatable = false)
    private boolean mcpSupport;

    @Column(name = "package_storage_key", length = 64, updatable = false)
    private String packageStorageKey;

    @Column(name = "package_file_name", length = 255, updatable = false)
    private String packageFileName;

    @Column(name = "package_file_size", updatable = false)
    private Long packageFileSize;

    @Column(name = "released_at", nullable = false, updatable = false)
    private LocalDateTime releasedAt;

    @Column(name = "archived_at", nullable = false, updatable = false)
    private LocalDateTime archivedAt;

    protected AgentVersion() { }

    // 이전 현재 버전의 모든 배포 정보를 새 버전 적용 전에 복사한다.
    public static AgentVersion snapshot(Agent agent, LocalDateTime archivedAt) {
        AgentVersion result = new AgentVersion();
        result.agent = agent;
        result.version = agent.getVersion();
        result.agentName = agent.getReleaseAgentName();
        result.description = agent.getReleaseDescription();
        result.prompt = agent.getPrompt();
        result.inputSchema = agent.getInputSchema();
        result.outputSchema = agent.getOutputSchema();
        result.requiredModel = agent.getRequiredModel();
        result.requiredTools = new ArrayList<>(agent.getRequiredTools());
        result.browserSupport = agent.isBrowserSupport();
        result.mcpSupport = agent.isMcpSupport();
        result.packageStorageKey = agent.getPackageStorageKey();
        result.packageFileName = agent.getPackageFileName();
        result.packageFileSize = agent.getPackageFileSize();
        result.releasedAt = agent.getReleasedAt();
        result.archivedAt = archivedAt;
        return result;
    }

    public Long getId() { return id; }
    public Agent getAgent() { return agent; }
    public String getVersion() { return version; }
    public String getAgentName() { return agentName; }
    public String getDescription() { return description; }
    public String getPrompt() { return prompt; }
    public String getInputSchema() { return inputSchema; }
    public String getOutputSchema() { return outputSchema; }
    public String getRequiredModel() { return requiredModel; }
    public List<String> getRequiredTools() { return requiredTools; }
    public boolean isBrowserSupport() { return browserSupport; }
    public boolean isMcpSupport() { return mcpSupport; }
    public String getPackageStorageKey() { return packageStorageKey; }
    public String getPackageFileName() { return packageFileName; }
    public Long getPackageFileSize() { return packageFileSize; }
    public LocalDateTime getReleasedAt() { return releasedAt; }
    public LocalDateTime getArchivedAt() { return archivedAt; }
}
