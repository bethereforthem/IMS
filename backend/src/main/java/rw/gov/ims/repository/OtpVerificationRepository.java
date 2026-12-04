package rw.gov.ims.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;
import rw.gov.ims.domain.OtpVerification;

import java.time.OffsetDateTime;
import java.util.Optional;
import java.util.UUID;

@Repository
public interface OtpVerificationRepository extends JpaRepository<OtpVerification, UUID> {

    /**
     * The newest unused, unexpired code matching this digest.
     *
     * <p>Ordering by creation and taking the first matters: a user who requested
     * several codes has several live rows, and the lookup must not error out on
     * finding more than one.
     */
    Optional<OtpVerification> findFirstByUserIdAndOtpHashAndUsedFalseAndExpiresAtGreaterThanOrderByCreatedAtDesc(
            UUID userId, String otpHash, OffsetDateTime now);
}
