package rw.gov.ims.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;
import org.hibernate.annotations.UuidGenerator;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * A versioned policy an operator must accept.
 *
 * <p>Publishing a new version does not amend the old one — it inserts a new row and
 * deactivates the previous, which is what forces everyone to re-accept. The history is
 * the point: an acceptance has to be attributable to the exact text that was shown.
 */
@Entity
@Table(name = "policy_documents")
@Getter
@Setter
public class PolicyDocument {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "policy_type", nullable = false)
    private String policyType;

    @Column(name = "version", nullable = false)
    private int version;

    @Column(name = "title", nullable = false)
    private String title;

    @Column(name = "summary")
    private String summary;

    @Column(name = "content", nullable = false)
    private String content;

    @Column(name = "is_active", nullable = false)
    private boolean active = true;

    @Column(name = "effective_date")
    private LocalDate effectiveDate;

    @Column(name = "created_by")
    private UUID createdBy;

    @Column(name = "created_by_name")
    private String createdByName;

    @Column(name = "created_at", nullable = false)
    private OffsetDateTime createdAt = OffsetDateTime.now();

    @Column(name = "updated_at", nullable = false)
    private OffsetDateTime updatedAt = OffsetDateTime.now();
}
