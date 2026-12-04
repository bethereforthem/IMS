package rw.gov.ims.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Embeddable;
import jakarta.persistence.EmbeddedId;
import jakarta.persistence.Entity;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;

import java.io.Serializable;
import java.time.OffsetDateTime;
import java.util.Objects;
import java.util.UUID;

/**
 * The link between a case and a person on its roster.
 *
 * <p>The table has a composite primary key {@code (case_id, suspect_id)} and no
 * surrogate id, so the link is naturally idempotent: re-adding the same person
 * violates the primary key rather than creating a second row.
 */
@Entity
@Table(name = "case_suspects")
@Getter
@Setter
public class CaseSuspect {

    @EmbeddedId
    private Key id;

    @Column(name = "role")
    private String role = "SUSPECT";

    @Column(name = "added_at", nullable = false)
    private OffsetDateTime addedAt = OffsetDateTime.now();

    public CaseSuspect() {
    }

    public CaseSuspect(UUID caseId, UUID suspectId, String role) {
        this.id = new Key(caseId, suspectId);
        this.role = role;
        this.addedAt = OffsetDateTime.now();
    }

    @Embeddable
    @Getter
    @Setter
    public static class Key implements Serializable {

        @Column(name = "case_id", nullable = false)
        private UUID caseId;

        @Column(name = "suspect_id", nullable = false)
        private UUID suspectId;

        public Key() {
        }

        public Key(UUID caseId, UUID suspectId) {
            this.caseId = caseId;
            this.suspectId = suspectId;
        }

        @Override
        public boolean equals(Object other) {
            if (this == other) {
                return true;
            }
            if (!(other instanceof Key key)) {
                return false;
            }
            return Objects.equals(caseId, key.caseId) && Objects.equals(suspectId, key.suspectId);
        }

        @Override
        public int hashCode() {
            return Objects.hash(caseId, suspectId);
        }
    }
}
