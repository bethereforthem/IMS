package rw.gov.ims.domain;

import com.fasterxml.jackson.databind.JsonNode;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * Investigative activity, as distinct from record reads (spec §12).
 *
 * <p>{@code audit_log} answers "who read record X". This answers the question an
 * oversight body actually asks about an intelligence system: who searched for whom, how
 * deep they expanded the result, how many records were withheld from them, and what
 * they exported. None of those map onto a single record read.
 */
@Entity
@Table(name = "intel_activity_log")
@Getter
@Setter
public class IntelActivityLog {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @Column(name = "id", updatable = false, nullable = false)
    private Long id;

    /** SEARCH | GRAPH | ENTITY | MAP | EXPAND | EXPORT | REPORT. */
    @Column(name = "activity", nullable = false)
    private String activity;

    @Column(name = "actor_id")
    private UUID actorId;

    @Column(name = "actor_badge")
    private String actorBadge;

    @Column(name = "actor_name")
    private String actorName;

    @Column(name = "actor_role")
    private String actorRole;

    @Column(name = "actor_institution")
    private String actorInstitution;

    @Column(name = "query")
    private String query;

    /** How the term was interpreted. A plain {@code text[]}, not an enum array. */
    @Column(name = "query_kinds")
    private String[] queryKinds;

    @Column(name = "subject_node_id")
    private String subjectNodeId;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "filters")
    private JsonNode filters;

    @Column(name = "result_count")
    private Integer resultCount;

    /** Records withheld from this caller. */
    @Column(name = "restricted_count")
    private Integer restrictedCount;

    @Column(name = "depth")
    private Integer depth;

    @Column(name = "ip_address")
    private String ipAddress;

    @Column(name = "device_info")
    private String deviceInfo;

    @Column(name = "gps_lat")
    private Double gpsLat;

    @Column(name = "gps_lng")
    private Double gpsLng;

    @Column(name = "session_id")
    private UUID sessionId;

    @Column(name = "event_timestamp", nullable = false)
    private OffsetDateTime eventTimestamp = OffsetDateTime.now();
}
