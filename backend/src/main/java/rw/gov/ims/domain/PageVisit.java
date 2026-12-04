package rw.gov.ims.domain;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.Getter;
import lombok.Setter;
import org.hibernate.annotations.UuidGenerator;

import java.time.OffsetDateTime;
import java.util.UUID;

/**
 * One page an operator opened, and how long they stayed.
 *
 * <p>The identity columns are denormalised from the session so a visit stays readable
 * after the session is revoked and its row is no longer interesting.
 */
@Entity
@Table(name = "page_visits")
@Getter
@Setter
public class PageVisit {

    @Id
    @GeneratedValue
    @UuidGenerator
    @Column(name = "id", updatable = false, nullable = false)
    private UUID id;

    @Column(name = "session_id")
    private UUID sessionId;

    @Column(name = "user_id")
    private UUID userId;

    @Column(name = "badge_number")
    private String badgeNumber;

    @Column(name = "institution")
    private String institution;

    @Column(name = "role")
    private String role;

    @Column(name = "page_path", nullable = false)
    private String pagePath;

    @Column(name = "page_title")
    private String pageTitle;

    @Column(name = "entered_at", nullable = false)
    private OffsetDateTime enteredAt = OffsetDateTime.now();

    @Column(name = "left_at")
    private OffsetDateTime leftAt;

    @Column(name = "duration_seconds")
    private Integer durationSeconds;
}
