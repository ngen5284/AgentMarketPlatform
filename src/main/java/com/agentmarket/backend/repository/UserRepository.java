package com.agentmarket.backend.repository;

import com.agentmarket.backend.entity.EmailAddressNormalizer;
import com.agentmarket.backend.entity.User;
import com.agentmarket.backend.entity.AuthProvider;
import com.agentmarket.backend.entity.UserRole;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Optional;
import java.util.List;

public interface UserRepository extends JpaRepository<User, Long> {
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select user from User user where user.id = :id")
    Optional<User> findByIdForUpdate(@Param("id") Long id);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select user from User user where user.email = :email")
    Optional<User> findStoredByEmailForUpdate(@Param("email") String email);

    long countByRoleAndProviderIn(UserRole role, List<AuthProvider> providers);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select user from User user where user.role = :role and user.provider in :providers order by user.id")
    List<User> findLoginCapableAdminsForUpdate(@Param("role") UserRole role,
                                               @Param("providers") List<AuthProvider> providers);
    // 조회 입력에도 저장할 때와 같은 이메일 정규화를 적용한다.
    default Optional<User> findByEmail(String email) {
        return findStoredByEmail(EmailAddressNormalizer.normalize(email));
    }

    default boolean existsByEmail(String email) {
        return existsStoredByEmail(EmailAddressNormalizer.normalize(email));
    }

    @Query("select user from User user where user.email = :email")
    Optional<User> findStoredByEmail(@Param("email") String email);

    @Query("select count(user) > 0 from User user where user.email = :email")
    boolean existsStoredByEmail(@Param("email") String email);

    Optional<User> findByGoogleId(String googleId);
}
