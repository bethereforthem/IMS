package rw.gov.ims.security;

import rw.gov.ims.common.ApiException;
import rw.gov.ims.domain.ServiceDesertion;

import java.util.Set;

/**
 * Who may read and who may write a desertion record.
 *
 * <p>Two rules, deliberately different from each other:
 *
 * <ul>
 *   <li><b>Reading</b> follows the case rule — NISS and RNP see every institution's
 *       desertions, everyone else sees their own. A deserted soldier is a national
 *       matter, so the police and the intelligence service must see RDF's losses
 *       without RDF having to forward them.</li>
 *   <li><b>Writing</b> is strictly own-institution, with no cross-institution
 *       exception at all. Declaring a person a deserter is an assertion about that
 *       institution's own establishment, and only that institution is in a position
 *       to make it. A NISS officer recording an RDF desertion would be putting a
 *       soldier on the national register on the word of an outsider.</li>
 * </ul>
 *
 * <p>Clearance applies on top of both. Deserter records are CONFIDENTIAL at minimum
 * and NISS's may be TOP_SECRET.
 */
public final class DesertionAccess {

    private DesertionAccess() {
    }

    /** Institutions with cross-institution READ visibility. Mirrors {@link CaseAccess}. */
    public static final Set<String> CROSS_INSTITUTION = CaseAccess.CROSS_INSTITUTION;

    /** The institutions that hold an establishment and can therefore lose people from it. */
    public static final Set<String> RECORDING_INSTITUTIONS =
            Set.of("RNP", "RIB", "RDF", "NISS", "RCS");

    /**
     * Returns a message to refuse a READ with, or {@code null} to allow.
     *
     * <p>Deliberately the same shape as {@link CaseAccess#denial} so the two rules can
     * be compared side by side rather than drifting apart.
     */
    public static String readDenial(AuthPayload user, String clearanceLevel, String institution) {
        int userRank = Rbac.clearanceRank(user.clearance());
        int recordRank = Rbac.clearanceRank(clearanceLevel == null ? "UNCLASSIFIED" : clearanceLevel);

        if (recordRank > userRank && !user.can("suspects:classify")) {
            return "Insufficient clearance — this record is classified " + clearanceLevel
                    + " and your clearance is " + user.clearance();
        }

        if (!CROSS_INSTITUTION.contains(user.institution())
                && institution != null
                && !institution.equals(user.institution())) {
            return "This desertion record belongs to another institution";
        }

        return null;
    }

    public static String readDenial(AuthPayload user, ServiceDesertion record) {
        return readDenial(user, record.getClearanceLevel(), record.getInstitution());
    }

    /**
     * Throw the 403 if the caller may not WRITE a desertion for this institution.
     *
     * <p>Note there is no cross-institution exception here, unlike reading. NISS's
     * broad read access does not extend to declaring another service's officer a
     * deserter.
     */
    public static void assertMayWriteFor(AuthPayload user, String institution) {
        if (institution == null || !RECORDING_INSTITUTIONS.contains(institution)) {
            throw ApiException.badRequest(
                    "institution must be one of " + RECORDING_INSTITUTIONS);
        }
        if (!institution.equals(user.institution())) {
            throw ApiException.forbidden(
                    "An institution may only record its own desertions — you are "
                            + user.institution() + " and this record is for " + institution);
        }
    }
}
