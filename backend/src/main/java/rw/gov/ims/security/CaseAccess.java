package rw.gov.ims.security;

import rw.gov.ims.common.ApiException;
import rw.gov.ims.domain.Case;

import java.util.Set;

/**
 * Who may reach a given case record — the port of {@code web/src/lib/case-access.ts}.
 *
 * <p>The collection endpoint caps its listing at the caller's clearance and scopes it
 * to their own institution. None of the by-id routes originally did either, so the
 * same record the list carefully hid was readable — and writable — by anyone who knew
 * or guessed its id: the case itself, its suspect roster, and the investigation report
 * carrying every victim's and witness's home address.
 *
 * <p>Filtering a collection without filtering the records it links to leaves those
 * records open, so the rule lives here and every case route calls it.
 */
public final class CaseAccess {

    private CaseAccess() {
    }

    /**
     * Institutions with cross-institution case visibility. Mirrors the same list used
     * by the listing query, so the collection and the item agree on who sees what.
     */
    public static final Set<String> CROSS_INSTITUTION = Set.of("NISS", "RNP");

    /**
     * Returns a message to refuse with, or {@code null} to allow.
     *
     * <p>{@code suspects:classify} is the system's existing "may reach above own
     * clearance" grant, held only by NISS_DIRECTOR.
     */
    public static String denial(AuthPayload user, String clearanceLevel, String leadInstitution) {
        int userRank = Rbac.clearanceRank(user.clearance());
        int recordRank = Rbac.clearanceRank(clearanceLevel == null ? "UNCLASSIFIED" : clearanceLevel);

        if (recordRank > userRank && !user.can("suspects:classify")) {
            return "Insufficient clearance — this case is classified " + clearanceLevel
                    + " and your clearance is " + user.clearance();
        }

        if (!CROSS_INSTITUTION.contains(user.institution())
                && leadInstitution != null
                && !leadInstitution.equals(user.institution())) {
            return "This case belongs to another institution";
        }

        return null;
    }

    public static String denial(AuthPayload user, Case record) {
        return denial(user, record.getClearanceLevel(), record.getLeadInstitution());
    }

    /** Throw the 403 if the caller may not reach this case. */
    public static void assertAllowed(AuthPayload user, Case record) {
        String denial = denial(user, record);
        if (denial != null) {
            throw ApiException.forbidden(denial);
        }
    }
}
