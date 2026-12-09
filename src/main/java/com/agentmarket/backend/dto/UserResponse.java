package com.agentmarket.backend.dto;

import com.agentmarket.backend.entity.AuthProvider;
import com.agentmarket.backend.entity.User;
import com.agentmarket.backend.entity.UserRole;

public record UserResponse(Long id, String email, String nickname,
                           AuthProvider provider, UserRole role) {
    public static UserResponse from(User user) {
        return new UserResponse(user.getId(), user.getEmail(), user.getNickname(),
                user.getProvider(), user.getRole());
    }
}
