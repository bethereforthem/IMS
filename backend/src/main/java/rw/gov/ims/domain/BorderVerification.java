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
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * One document check at a border post.
 *
 * <p>{@code nida_verified} is a nullable Boolean on purpose: null means the national
 * register was never consulted, which is a different fact from it answering no.
 *
 * <p>{@code verification_status} and {@code risk_level} are CHECK constraints rather
 * than enums, so an unrecognised value fails the insert instead of being coerced.
 */
@Entity
@Table(name = "border_verifications")
@Getter
@Setter
public class BorderVerification {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    // ---- Document ----
    @Column(name = "doc_type", nullable = false)
    private String docType;

    @Column(name = "doc_number")
    private String docNumber;

    @Column(name = "full_name")
    private String fullName;

    @Column(name = "first_name")
    private String firstName;

    @Column(name = "last_name")
    private String lastName;

    @Column(name = "date_of_birth")
    private LocalDate dateOfBirth;

    @Column(name = "nationality")
    private String nationality;

    @Column(name = "gender")
    private String gender;

    @Column(name = "expiry_date")
    private LocalDate expiryDate;

    @Column(name = "issuing_country")
    private String issuingCountry;

    @Column(name = "issuing_authority")
    private String issuingAuthority;

    @Column(name = "mrz_line1")
    private String mrzLine1;

    @Column(name = "mrz_line2")
    private String mrzLine2;

    @Column(name = "raw_ocr_text")
    private String rawOcrText;

    // ---- Scan metadata ----
    @Column(name = "scan_method", nullable = false)
    private String scanMethod = "MANUAL";

    @Column(name = "ocr_confidence")
    private BigDecimal ocrConfidence;

    @Column(name = "scan_failed", nullable = false)
    private boolean scanFailed = false;

    @Column(name = "scan_failure_reason")
    private String scanFailureReason;

    // ---- Lookup results ----
    @Column(name = "ims_suspect_id")
    private UUID imsSuspectId;

    @Column(name = "suspect_match", nullable = false)
    private boolean suspectMatch = false;

    @Column(name = "warrant_match", nullable = false)
    private boolean warrantMatch = false;

    @Column(name = "watchlist_match", nullable = false)
    private boolean watchlistMatch = false;

    @Column(name = "interpol_match", nullable = false)
    private boolean interpolMatch = false;

    /** Null means the register was never consulted. */
    @Column(name = "nida_verified")
    private Boolean nidaVerified;

    // ---- Outcome ----
    @Column(name = "verification_status", nullable = false)
    private String verificationStatus = "CLEAN";

    @Column(name = "risk_level", nullable = false)
    private String riskLevel = "LOW";

    @Column(name = "alert_id")
    private UUID alertId;

    @Column(name = "notes")
    private String notes;

    // ---- Officer and device ----
    @Column(name = "officer_id", nullable = false)
    private UUID officerId;

    @Column(name = "badge_number", nullable = false)
    private String badgeNumber;

    @Column(name = "institution", nullable = false)
    private String institution;

    @Column(name = "device_type")
    private String deviceType;

    @Column(name = "device_info")
    private String deviceInfo;

    @Column(name = "ip_address")
    private String ipAddress;

    // ---- Location ----
    @Column(name = "border_post")
    private String borderPost;

    @Column(name = "location_lat")
    private BigDecimal locationLat;

    @Column(name = "location_lng")
    private BigDecimal locationLng;

    @Column(name = "intelligence_event_id")
    private UUID intelligenceEventId;

    @Column(name = "verified_at", nullable = false)
    private OffsetDateTime verifiedAt = OffsetDateTime.now();
}
