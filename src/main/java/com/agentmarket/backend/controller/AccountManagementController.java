package com.agentmarket.backend.controller;

import com.agentmarket.backend.dto.AccountDeletionRequest;
import com.agentmarket.backend.dto.NicknameUpdateRequest;
import com.agentmarket.backend.dto.PasswordChangeRequest;
import com.agentmarket.backend.dto.UserResponse;
import com.agentmarket.backend.service.AccountManagementService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/users/me")
public class AccountManagementController {
    private final AccountManagementService accounts;

    public AccountManagementController(AccountManagementService accounts) { this.accounts = accounts; }

    @PatchMapping
    public UserResponse changeNickname(@Valid @RequestBody NicknameUpdateRequest request,
                                       Authentication authentication) {
        return accounts.changeNickname((Long) authentication.getPrincipal(), request.nickname());
    }

    @PostMapping("/password")
    public ResponseEntity<Void> changePassword(@Valid @RequestBody PasswordChangeRequest request,
            Authentication authentication, HttpServletRequest servletRequest) {
        accounts.changePassword((Long) authentication.getPrincipal(), request);
        invalidateCurrentSession(servletRequest);
        return ResponseEntity.noContent().build();
    }

    @DeleteMapping
    public ResponseEntity<Void> withdraw(@Valid @RequestBody AccountDeletionRequest request,
            Authentication authentication, HttpServletRequest servletRequest) {
        accounts.withdraw((Long) authentication.getPrincipal(), request);
        invalidateCurrentSession(servletRequest);
        return ResponseEntity.noContent().build();
    }

    private void invalidateCurrentSession(HttpServletRequest request) {
        if (request.getSession(false) != null) request.getSession(false).invalidate();
        SecurityContextHolder.clearContext();
    }
}
