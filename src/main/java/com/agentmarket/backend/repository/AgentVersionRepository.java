package com.agentmarket.backend.repository;

import com.agentmarket.backend.entity.AgentVersion;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface AgentVersionRepository extends JpaRepository<AgentVersion, Long> {
    List<AgentVersion> findByAgentId(String agentId);
    Optional<AgentVersion> findByAgentIdAndVersion(String agentId, String version);
    boolean existsByAgentIdAndVersion(String agentId, String version);
}
