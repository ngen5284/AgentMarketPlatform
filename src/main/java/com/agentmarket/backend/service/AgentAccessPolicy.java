package com.agentmarket.backend.service;

import com.agentmarket.backend.entity.Agent;
import com.agentmarket.backend.entity.AgentVisibility;
import com.agentmarket.backend.entity.AuthProvider;
import com.agentmarket.backend.entity.User;
import com.agentmarket.backend.entity.UserRole;
import com.agentmarket.backend.exception.AccountAuthException;
import com.agentmarket.backend.exception.AgentNotFoundException;
import com.agentmarket.backend.repository.UserRepository;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

@Service
public class AgentAccessPolicy {
    private final UserRepository users;

    public AgentAccessPolicy(UserRepository users) {
        this.users = users;
    }

    public User requireUser(Long actorId) {
        User actor = actorId == null ? null : users.findById(actorId).orElse(null);
        if (actor == null) throw new AccountAuthException(HttpStatus.UNAUTHORIZED, "인증이 필요합니다.");
        if (actor.getProvider() != AuthProvider.LOCAL && actor.getProvider() != AuthProvider.GOOGLE) {
            throw new AccountAuthException(HttpStatus.FORBIDDEN, "시스템 계정은 Agent API를 사용할 수 없습니다.");
        }
        return actor;
    }

    public User requireUserForUpdate(Long actorId) {
        User actor = actorId == null ? null : users.findByIdForUpdate(actorId).orElse(null);
        if (actor == null) throw new AccountAuthException(HttpStatus.UNAUTHORIZED, "인증이 필요합니다.");
        if (actor.getProvider() != AuthProvider.LOCAL && actor.getProvider() != AuthProvider.GOOGLE) {
            throw new AccountAuthException(HttpStatus.FORBIDDEN, "시스템 계정은 Agent API를 사용할 수 없습니다.");
        }
        return actor;
    }

    public User requireAdmin(Long actorId) {
        User actor = requireUser(actorId);
        // 세션 권한이 아닌 현재 DB 권한을 기준으로 판단한다.
        if (actor.getRole() != UserRole.ADMIN) {
            throw new AccountAuthException(HttpStatus.FORBIDDEN, "관리자 권한이 필요합니다.");
        }
        return actor;
    }

    public User requireAdminForUpdate(Long actorId) {
        User actor = requireUserForUpdate(actorId);
        if (actor.getRole() != UserRole.ADMIN) {
            throw new AccountAuthException(HttpStatus.FORBIDDEN, "관리자 권한이 필요합니다.");
        }
        return actor;
    }

    public boolean canView(Agent agent, Long actorId) {
        if (agent.getVisibility() == AgentVisibility.PUBLIC) return true;
        if (actorId == null) return false;
        User actor = users.findById(actorId).orElse(null);
        if (actor == null || (actor.getProvider() != AuthProvider.LOCAL
                && actor.getProvider() != AuthProvider.GOOGLE)) return false;
        return actor.getRole() == UserRole.ADMIN || (agent.getOwner() != null
                && agent.getOwner().getId().equals(actor.getId()));
    }

    public Agent requireVisible(Agent agent, Long actorId) {
        if (!canView(agent, actorId)) throw new AgentNotFoundException(agent.getId());
        return agent;
    }
}
