package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.UserPolicyAcceptance;

import java.util.List;
import java.util.UUID;

@Repository
public interface UserPolicyAcceptanceRepository extends JpaRepository<UserPolicyAcceptance, UUID> {

    List<UserPolicyAcceptance> findByUserId(UUID userId);

    boolean existsByUserIdAndPolicyDocumentId(UUID userId, UUID policyDocumentId);

    long countByPolicyDocumentId(UUID policyDocumentId);
}
