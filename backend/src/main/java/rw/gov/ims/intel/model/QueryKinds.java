package rw.gov.ims.intel.model;

/**
 * What kind of identifier the user typed — drives which lookups run.
 *
 * <p>A query can legitimately be several kinds at once, so classification returns
 * every plausible kind rather than forcing a single guess.
 */
public final class QueryKinds {

    private QueryKinds() {
    }

    public static final String NAME = "name";
    public static final String NID = "nid";
    public static final String PASSPORT = "passport";
    public static final String PHONE = "phone";
    public static final String EMAIL = "email";
    public static final String CASE_REFERENCE = "case_reference";
    public static final String IMS_REFERENCE = "ims_reference";
    public static final String VEHICLE = "vehicle";
    public static final String LOCATION = "location";
    public static final String DATE = "date";
    public static final String FREE = "free";
}
