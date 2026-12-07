package rw.gov.ims.tracking;

import org.junit.jupiter.api.Test;
import rw.gov.ims.security.AuthPayload;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

class TrackingAccessTest {

    private static AuthPayload user(String role, String institution) {
        return new AuthPayload(UUID.randomUUID(), "B-1", "Test User", institution, role, "SECRET",
                UUID.randomUUID(), null, true);
    }

    private final AuthPayload rnpCommander = user("RNP_COMMANDER", "RNP");
    private final AuthPayload rnpDetective = user("RNP_DETECTIVE", "RNP");
    private final AuthPayload rnpPatrol = user("RNP_PATROL", "RNP");
    private final AuthPayload rdfCommander = user("RDF_COMMANDER", "RDF");
    private final AuthPayload nissOfficer = user("NISS_OFFICER", "NISS");
    private final AuthPayload admin = user("SYSTEM_ADMIN", "RNP");

    @Test
    void anInstitutionSeesOnlyItsOwnTrackers() {
        assertThat(TrackingAccess.canSeeDevice(rnpCommander, "RNP")).isTrue();
        assertThat(TrackingAccess.canSeeDevice(rnpCommander, "RDF")).isFalse();
        assertThat(TrackingAccess.canSeeDevice(rnpDetective, "RNP")).isTrue();
    }

    @Test
    void nissSeesEveryInstitutionsTrackersButManagesNone() {
        assertThat(TrackingAccess.canSeeDevice(nissOfficer, "RDF")).isTrue();
        assertThat(TrackingAccess.canManageDevice(nissOfficer, "RDF")).isFalse();
    }

    @Test
    void theOfficersCarryingTrackersAndTheAdminSeeNoPositions() {
        assertThat(TrackingAccess.canSeeDevice(rnpPatrol, "RNP")).isFalse();
        // The system administrator manages accounts, never location data.
        assertThat(TrackingAccess.canSeeDevice(admin, "RNP")).isFalse();
    }

    @Test
    void onlyTheOwningInstitutionManagesADevice() {
        assertThat(TrackingAccess.canManageDevice(rnpCommander, "RNP")).isTrue();
        assertThat(TrackingAccess.canManageDevice(rnpCommander, "RDF")).isFalse();
        assertThat(TrackingAccess.canManageDevice(rnpDetective, "RNP")).isFalse();
    }

    @Test
    void anSosOnAJointOperationCanBeHandledByAPartnerInstitution() {
        assertThat(TrackingAccess.canHandleSos(rdfCommander, "RNP", false)).isFalse();
        assertThat(TrackingAccess.canHandleSos(rdfCommander, "RNP", true)).isTrue();
        // Sharing the operation does not give the permission itself.
        assertThat(TrackingAccess.canHandleSos(rnpDetective, "RNP", true)).isFalse();
    }
}
