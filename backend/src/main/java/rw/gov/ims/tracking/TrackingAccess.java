package rw.gov.ims.tracking;

import rw.gov.ims.security.AuthPayload;

/**
 * Who may see and manage field trackers. Pure functions, unit-tested.
 *
 * <p>Positions are personal data about officers (Law N° 058/2021), so they are
 * not shared estate-wide by default:
 * <ul>
 *   <li>{@code tracking:read} sees the trackers of the caller's own institution;</li>
 *   <li>{@code tracking:read:all} (NISS) sees every institution's;</li>
 *   <li>{@code tracking:manage} registers, assigns and disables its institution's devices;</li>
 *   <li>{@code tracking:sos} acknowledges and resolves SOS alerts it can see.</li>
 * </ul>
 * A tracker committed to an operation is also visible, on that operation's map, to
 * everyone who may see the operation: that is the command picture the operation
 * needs, and the operation's own access rules (institution, clearance) apply.
 */
public final class TrackingAccess {

    private TrackingAccess() {
    }

    public static final String READ = "tracking:read";
    public static final String READ_ALL = "tracking:read:all";
    public static final String MANAGE = "tracking:manage";
    public static final String SOS = "tracking:sos";

    public static boolean canSeeDevice(AuthPayload user, String deviceInstitution) {
        if (user.can(READ_ALL)) {
            return true;
        }
        return user.can(READ) && user.institution() != null && user.institution().equals(deviceInstitution);
    }

    /** NISS's estate-wide read does not extend to managing other institutions' hardware. */
    public static boolean canManageDevice(AuthPayload user, String deviceInstitution) {
        return user.can(MANAGE) && user.institution() != null && user.institution().equals(deviceInstitution);
    }

    /**
     * @param sharesActiveOperation the device is on an active operation the caller's
     *                              institution leads or takes part in
     */
    public static boolean canHandleSos(AuthPayload user, String deviceInstitution, boolean sharesActiveOperation) {
        return user.can(SOS) && (canSeeDevice(user, deviceInstitution) || sharesActiveOperation);
    }
}
