package rw.gov.ims.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * A single administrative switch, stored as a JSON-encoded string under a key.
 *
 * <p>The table has no {@code id} column — {@code key} is the primary key. Probing it
 * by {@code id} returns nothing and reads as "table missing".
 */
@Entity
@Table(name = "system_controls")
@Getter
@Setter
public class SystemControl {

    @Id
    @Column(name = "key", nullable = false, updatable = false)
    private String key;

    /** JSON text: a boolean, a list of services, or a map of institution to reason. */
    @Column(name = "value", nullable = false)
    private String value;

    @Column(name = "description")
    private String description;

    @Column(name = "set_by")
    private UUID setBy;

    @Column(name = "set_at", nullable = false)
    private OffsetDateTime setAt = OffsetDateTime.now();
}
