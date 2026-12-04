package rw.gov.ims.intel.model;

/**
 * Where a node or edge came from — always populated, never guessed.
 *
 * <p>The intelligence layer never owns data: every node and edge it produces is
 * derived at query time from a row that already lives in an operational table. That
 * is a hard architectural rule, and this record is what enforces it — a relationship
 * is a <em>view</em> over a source record, so it always carries the way back to the
 * row it came from and can never drift from it.
 *
 * @param sourceTable       operational table the fact was read from
 * @param sourceId          primary key of the row (composite keys joined by ':')
 * @param sourceInstitution institution that owns the row, when the row says so
 * @param recordType        human label for the kind of record ("Custody Record")
 * @param reference         case/IMS/warrant reference the record carries, if any
 * @param recordedAt        when the row was written
 * @param occurredAt        when the real-world event happened, if different
 * @param updatedAt         last mutation timestamp on the row
 * @param classification    clearance level attached to the row, if it carries one
 */
public record Provenance(
        String sourceTable,
        String sourceId,
        String sourceInstitution,
        String recordType,
        String reference,
        String recordedAt,
        String occurredAt,
        String updatedAt,
        String classification) {

    public static Provenance of(String sourceTable, String sourceId, String recordType) {
        return new Provenance(sourceTable, sourceId, null, recordType, null, null, null, null, null);
    }

    /** Fluent builder for the optional half — mirrors the `extra` object in the TS. */
    public static Builder builder(String sourceTable, String sourceId, String recordType) {
        return new Builder(sourceTable, sourceId, recordType);
    }

    /** Key used to deduplicate provenance lists. */
    public String dedupeKey() {
        return sourceTable + ":" + sourceId;
    }

    public static final class Builder {
        private final String sourceTable;
        private final String sourceId;
        private final String recordType;
        private String sourceInstitution;
        private String reference;
        private String recordedAt;
        private String occurredAt;
        private String updatedAt;
        private String classification;

        private Builder(String sourceTable, String sourceId, String recordType) {
            this.sourceTable = sourceTable;
            this.sourceId = sourceId;
            this.recordType = recordType;
        }

        public Builder institution(String v) {
            this.sourceInstitution = v;
            return this;
        }

        public Builder reference(String v) {
            this.reference = v;
            return this;
        }

        public Builder recordedAt(String v) {
            this.recordedAt = v;
            return this;
        }

        public Builder occurredAt(String v) {
            this.occurredAt = v;
            return this;
        }

        public Builder updatedAt(String v) {
            this.updatedAt = v;
            return this;
        }

        public Builder classification(String v) {
            this.classification = v;
            return this;
        }

        public Provenance build() {
            return new Provenance(sourceTable, sourceId, sourceInstitution, recordType,
                    reference, recordedAt, occurredAt, updatedAt, classification);
        }
    }
}
