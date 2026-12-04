package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.InterpolNotice;

import java.util.List;
import java.util.UUID;

@Repository
public interface InterpolNoticeRepository extends JpaRepository<InterpolNotice, UUID> {

    /**
     * Whether a person is the subject of any notice at all.
     *
     * <p>Deliberately separate from {@link #findBySuspectIdAndActiveTrue}: the decision
     * "is this person clear?" must not depend on a row fetch succeeding, and this test
     * is the one the border check and the checkpoint check make. The rows are read only
     * afterwards, to describe a finding already made.
     */
    boolean existsBySuspectId(UUID suspectId);

    /** The live notices held against a person, for describing a hit. */
    List<InterpolNotice> findBySuspectIdAndActiveTrue(UUID suspectId);
}
