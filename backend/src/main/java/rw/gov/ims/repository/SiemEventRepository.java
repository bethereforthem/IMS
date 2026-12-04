package rw.gov.ims.repository;

import org.springframework.data.jpa.domain.Specification;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.SiemEvent;

import java.util.UUID;

/**
 * Filtering is done with {@link Specification} rather than a JPQL query carrying
 * {@code (:param is null or column = :param)} pairs.
 *
 * <p>That pattern does not survive this connection: the JDBC URL sets
 * {@code stringtype=unspecified} so the enum columns can be written as text, which also
 * leaves Postgres unable to infer a type for a parameter appearing only in {@code ? is
 * null} — it rejects the statement with "could not determine data type of parameter".
 * Building the predicate list means an absent filter contributes no parameter at all.
 */
@Repository
public interface SiemEventRepository extends JpaRepository<SiemEvent, UUID>,
        JpaSpecificationExecutor<SiemEvent> {

    /** Matches every event; filters are added only when supplied. */
    static Specification<SiemEvent> matching(Boolean reviewed, String severity) {
        return (root, query, cb) -> {
            var predicates = new java.util.ArrayList<jakarta.persistence.criteria.Predicate>();
            if (reviewed != null) {
                predicates.add(cb.equal(root.get("reviewed"), reviewed));
            }
            if (severity != null && !severity.isBlank()) {
                predicates.add(cb.equal(root.get("severity"), severity));
            }
            return predicates.isEmpty()
                    ? cb.conjunction()
                    : cb.and(predicates.toArray(jakarta.persistence.criteria.Predicate[]::new));
        };
    }
}
