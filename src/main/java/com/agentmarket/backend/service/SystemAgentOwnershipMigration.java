package com.agentmarket.backend.service;

import com.agentmarket.backend.entity.AuthProvider;
import com.agentmarket.backend.entity.User;
import com.agentmarket.backend.entity.UserRole;
import com.agentmarket.backend.repository.AgentRepository;
import com.agentmarket.backend.repository.UserRepository;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

@Service
public class SystemAgentOwnershipMigration {
    private static final Logger log = LoggerFactory.getLogger(SystemAgentOwnershipMigration.class);
    private final UserRepository users;
    private final AgentRepository agents;
    private final TransactionTemplate transactions;

    public SystemAgentOwnershipMigration(UserRepository users, AgentRepository agents,
                                         PlatformTransactionManager transactionManager) {
        this.users = users;
        this.agents = agents;
        this.transactions = new TransactionTemplate(transactionManager);
    }

    @EventListener(ApplicationReadyEvent.class)
    public void migrateOnStartup() {
        try {
            migrate();
        } catch (RuntimeException exception) {
            // 시작 실패를 숨기지 않아 소유권이 불완전한 상태로 서비스를 계속하지 않는다.
            log.error("기존 Agent의 SYSTEM_ADMIN 소유권 이관에 실패했습니다.", exception);
            throw exception;
        }
    }

    public int migrate() {
        try {
            return transactions.execute(status -> backfill());
        } catch (DataIntegrityViolationException exception) {
            // 시스템 계정이 생성된 경우에만 동시 최초 생성 충돌로 보고 한 번 재시도한다.
            if (users.findByEmail(User.SYSTEM_ADMIN_EMAIL).isEmpty()) {
                throw exception;
            }
            return transactions.execute(status -> backfill());
        }
    }

    private int backfill() {
        User system = users.findByEmail(User.SYSTEM_ADMIN_EMAIL).orElse(null);
        if (system == null) {
            system = users.saveAndFlush(User.systemAdmin());
        } else if (system.getProvider() != AuthProvider.SYSTEM || system.getRole() != UserRole.ADMIN
                || !"SYSTEM_ADMIN".equals(system.getNickname())
                || system.getPasswordHash() != null || system.getGoogleId() != null) {
            throw new IllegalStateException("시스템 계정 식별 정보가 이미 사용 중입니다.");
        }
        // 소유자 없는 기존 행만 갱신한다. 이미 지정된 소유권과 파일 정보는 건드리지 않는다.
        int moved = agents.assignUnownedTo(system);
        if (agents.countByOwnerIsNull() != 0) {
            throw new IllegalStateException("기존 Agent의 소유권 이전이 완료되지 않았습니다.");
        }
        return moved;
    }
}
