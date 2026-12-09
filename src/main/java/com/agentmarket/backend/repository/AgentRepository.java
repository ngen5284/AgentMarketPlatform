// Agent 데이터의 DB 저장 및 조회를 담당하는 Repository
package com.agentmarket.backend.repository;

import com.agentmarket.backend.entity.Agent; // DB 접근 대상으로 사용할 Agent Entity
import com.agentmarket.backend.entity.User;
import org.springframework.data.jpa.repository.JpaRepository; // 기본 CRUD와 페이징 기능을 제공받기 위해 사용
import org.springframework.data.jpa.repository.EntityGraph;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query; // Agent 검색 조건을 JPQL로 직접 정의하기 위해 사용
import org.springframework.data.jpa.repository.Lock;
import jakarta.persistence.LockModeType;
import org.springframework.data.repository.query.Param; // JPQL의 keyword 이름과 메서드 인자를 연결하기 위해 사용

import java.util.List; // 조회된 여러 Agent를 목록 형태로 반환하기 위해 사용
import java.util.Optional;

public interface AgentRepository extends JpaRepository<Agent, String> { // Agent Entity를 관리하며 String 타입 id를 Primary Key로 사용하는 Repository

    @Modifying(flushAutomatically = true)
    @Query("update Agent agent set agent.owner = :system, agent.author = 'SYSTEM_ADMIN' where agent.owner.id = :ownerId")
    int transferOwnedBy(@Param("ownerId") Long ownerId, @Param("system") User system);

    @Override
    @EntityGraph(attributePaths = "owner")
    List<Agent> findAll();

    @Override
    @EntityGraph(attributePaths = "owner")
    Optional<Agent> findById(String id);

    // 배포·수정·삭제가 같은 Agent를 동시에 갱신하지 못하도록 행 잠금을 획득한다.
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select agent from Agent agent where agent.id = :id")
    Optional<Agent> findByIdForUpdate(@Param("id") String id);

    // Agent 이름 또는 설명에 keyword가 포함된 Agent를 대소문자 구분 없이 검색
    @Query("""
            SELECT agent
            FROM Agent agent
            WHERE LOWER(agent.agentName) LIKE LOWER(CONCAT('%', :keyword, '%'))
               OR LOWER(agent.description) LIKE LOWER(CONCAT('%', :keyword, '%'))
            """)
    @EntityGraph(attributePaths = "owner")
    List<Agent> searchByKeyword(@Param("keyword") String keyword);

    @Query("""
            select agent from Agent agent
            where (:keyword is null or lower(agent.agentName) like concat('%', :keyword, '%')
                   or lower(agent.description) like concat('%', :keyword, '%'))
              and (:requiredModel is null or lower(trim(agent.requiredModel)) = :requiredModel)
              and (:mcpSupport is null or agent.mcpSupport = :mcpSupport)
              and (:browserSupport is null or agent.browserSupport = :browserSupport)
            """)
    @EntityGraph(attributePaths = "owner")
    List<Agent> findFiltered(@Param("keyword") String keyword,
                             @Param("requiredModel") String requiredModel,
                             @Param("mcpSupport") Boolean mcpSupport,
                             @Param("browserSupport") Boolean browserSupport);

    @Modifying
    @Query("update Agent agent set agent.downloadCount = agent.downloadCount + 1 where agent.id = :id")
    int incrementDownloadCount(@Param("id") String id);

    // 메서드 이름을 기반으로 MCP 사용을 지원하는 Agent만 조회
    @EntityGraph(attributePaths = "owner")
    List<Agent> findByMcpSupportTrue();

    @EntityGraph(attributePaths = "owner")
    @Query("select agent from Agent agent where agent.owner.id = :ownerId order by agent.createdAt desc, agent.id asc")
    List<Agent> findOwnedBy(@Param("ownerId") Long ownerId);

    long countByOwnerIsNull();

    @Modifying(flushAutomatically = true, clearAutomatically = true)
    @Query("update Agent agent set agent.owner = :owner where agent.owner is null")
    int assignUnownedTo(@Param("owner") User owner);
}
