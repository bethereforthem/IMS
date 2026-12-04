package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.PolicyDocument;

import java.util.List;
import java.util.UUID;

@Repository
public interface PolicyDocumentRepository extends JpaRepository<PolicyDocument, UUID> {

    List<PolicyDocument> findByActiveTrueOrderByPolicyTypeAsc();

    List<PolicyDocument> findByOrderByPolicyTypeAscVersionDesc();

    /** The highest version yet issued for a type, so the next one can follow it. */
    @Query("select coalesce(max(p.version), 0) from PolicyDocument p where p.policyType = :type")
    int highestVersion(@Param("type") String type);

    List<PolicyDocument> findByPolicyTypeAndActiveTrue(String policyType);
}
