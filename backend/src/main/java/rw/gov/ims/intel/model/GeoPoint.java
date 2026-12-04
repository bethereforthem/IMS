package rw.gov.ims.intel.model;

/**
 * A point that can be drawn on the crime map.
 *
 * @param nodeId        node this location belongs to, so map ↔ graph selection stays
 *                      in sync
 * @param subjectNodeId node the location is <em>about</em> (the person/case), for the
 *                      "show on map" action
 * @param kind          drives marker symbology; spec §8 wants a distinct symbol per
 *                      event kind
 */
public record GeoPoint(
        String id,
        String nodeId,
        String subjectNodeId,
        double lat,
        double lng,
        String label,
        String kind,
        String province,
        String district,
        String sector,
        String cell,
        String village,
        String occurredAt,
        String institution,
        Provenance provenance) {

    public static final String CRIME_SCENE = "CRIME_SCENE";
    public static final String INCIDENT = "INCIDENT";
    public static final String RESIDENCE = "RESIDENCE";
    public static final String WORKPLACE = "WORKPLACE";
    public static final String CUSTODY = "CUSTODY";
    public static final String SIGHTING = "SIGHTING";
    public static final String REPORT = "REPORT";
    public static final String BIRTHPLACE = "BIRTHPLACE";
    public static final String CASE = "CASE";
    public static final String OTHER = "OTHER";
}
