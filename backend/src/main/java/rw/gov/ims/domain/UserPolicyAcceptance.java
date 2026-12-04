package rw.gov.ims.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;
import org.hibernate.annotations.UuidGenerator;

import java.math.BigDecimal;
import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * The record that one operator accepted one version of one policy.
 *
 * <p>The version is copied onto the row rather than being read through the document, so
 * the evidence survives the document being superseded. The identity and device columns
 * are likewise denormalised — an acceptance is a legal record and must stand on its own.
 */
@Entity
@Table(name = "user_policy_acceptances")
@Getter
@Setter
public class UserPolicyAcceptance {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "user_id", nullable = false)
    private UUID userId;

    @Column(name = "policy_document_id", nullable = false)
    private UUID policyDocumentId;

    @Column(name = "policy_type", nullable = false)
    private String policyType;

    @Column(name = "policy_version", nullable = false)
    private int policyVersion;

    @Column(name = "accepted_at", nullable = false)
    private OffsetDateTime acceptedAt = OffsetDateTime.now();

    @Column(name = "ip_address")
    private String ipAddress;

    @Column(name = "device_info")
    private String deviceInfo;

    @Column(name = "gps_lat")
    private BigDecimal gpsLat;

    @Column(name = "gps_lng")
    private BigDecimal gpsLng;

    @Column(name = "badge_number")
    private String badgeNumber;

    @Column(name = "full_name")
    private String fullName;

    @Column(name = "institution")
    private String institution;

    @Column(name = "role")
    private String role;
}
