package com.agentmarket.backend.repository;

import com.agentmarket.backend.entity.EmailDispatchState;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Optional;

public interface EmailDispatchStateRepository extends JpaRepository<EmailDispatchState, String> {
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select state from EmailDispatchState state where state.email = :email")
    Optional<EmailDispatchState> findForUpdate(@Param("email") String email);
}
