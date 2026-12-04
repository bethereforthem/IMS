package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.InstitutionAccountDelegation;

import java.util.List;

@Repository
public interface InstitutionAccountDelegationRepository
        extends JpaRepository<InstitutionAccountDelegation, String> {

    /**
     * All grants in a stable order.
     *
     * <p>Ordered by institution name so the administrator's panel does not reshuffle
     * between loads — a row that moves while being clicked is a row toggled by
     * accident, and these rows control who may open accounts.
     */
    List<InstitutionAccountDelegation> findAllByOrderByInstitutionAsc();
}
