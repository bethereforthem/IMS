package rw.gov.ims.service.identity;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Locale;
import java.util.UUID;

/**
 * Reads and writes the face-match corpus.
 *
 * <h2>Why this is a JdbcTemplate class and not a JpaRepository interface</h2>
 * <p>Every other store in this codebase is a Spring Data interface, and departing
 * from that needs a reason. The reason is {@code REAL[]}.
 *
 * <p>The datasource sets {@code stringtype=unspecified} so that Postgres enum
 * columns can be written as text. That rescue does <b>not</b> extend to arrays —
 * Hibernate binds an array through {@code createArrayOf("varchar", …)} and
 * Postgres rejects the statement with "expression is of type character varying[]".
 * {@code AlertRepository.insertTargeted} already works around this for one column
 * by passing a Postgres array literal and casting it in SQL; a 512-element float
 * vector read and written on every match is not a place to keep applying that
 * workaround by hand.
 *
 * <p>So the vector never passes through Hibernate. It is written as a literal cast
 * to {@code real[]} and read back as {@code text} and parsed here. The metadata
 * around it is small enough that a projection is clearer than an entity.
 *
 * <h2>Embeddings never leave the server</h2>
 * <p>Nothing in this class is reachable from a controller and no method returns a
 * vector to anything that could serialise it. A client holding the corpus can
 * match against everyone, offline, forever — which is a different and much larger
 * disclosure than being told whether one person matched.
 */
@Repository
public class FaceEmbeddingStore {

    private final JdbcTemplate jdbc;

    public FaceEmbeddingStore(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * One stored face, ready to score.
     *
     * @param vector already L2-normalised — normalisation happens on write, so the
     *               matcher's dot product is a cosine similarity without having to
     *               trust whatever the extractor sent
     */
    public record StoredFace(UUID id,
                             UUID mediaId,
                             UUID suspectId,
                             String model,
                             String clearanceLevel,
                             float[] vector) {
    }

    /**
     * Whether the corpus table exists.
     *
     * <p>A {@code to_regclass} probe rather than a try/catch, for the reason this
     * codebase has hit twice already: once a statement fails inside a Postgres
     * transaction the whole transaction is poisoned, so catching the exception
     * hides the failure without undoing it and the caller fails later, somewhere
     * unrelated.
     */
    @Transactional(readOnly = true)
    public boolean tableExists() {
        Boolean present = jdbc.queryForObject(
                "select to_regclass('public.person_face_embeddings') is not null", Boolean.class);
        return Boolean.TRUE.equals(present);
    }

    /**
     * The corpus a caller is cleared to match against.
     *
     * <p>Clearance is applied in SQL, not after scoring. A face match that
     * surfaced a candidate whose file the officer could not have opened would be a
     * way of reading the classified register one photograph at a time.
     *
     * <p>The model and dimension are part of the filter because two embeddings from
     * different models are not comparable — scoring them against each other returns
     * confident nonsense rather than an error.
     */
    @Transactional(readOnly = true)
    public List<StoredFace> corpus(String model, int dimension, List<String> clearances) {
        if (clearances == null || clearances.isEmpty()) {
            return List.of();
        }
        String sql = """
                select e.id, e.media_id, e.suspect_id, e.model, e.clearance_level::text,
                       e.embedding::text
                  from person_face_embeddings e
                 where e.model = ?
                   and e.dimension = ?
                   and e.clearance_level::text = any(string_to_array(?, ','))
                """;
        return jdbc.query(sql, (rs, i) -> new StoredFace(
                        UUID.fromString(rs.getString(1)),
                        UUID.fromString(rs.getString(2)),
                        UUID.fromString(rs.getString(3)),
                        rs.getString(4),
                        rs.getString(5),
                        parseVector(rs.getString(6))),
                model, dimension, String.join(",", clearances));
    }

    /** How many faces are held for one person, for the profile and the harness. */
    @Transactional(readOnly = true)
    public int countForSuspect(UUID suspectId) {
        Integer n = jdbc.queryForObject(
                "select count(*) from person_face_embeddings where suspect_id = ?",
                Integer.class, suspectId);
        return n == null ? 0 : n;
    }

    @Transactional(readOnly = true)
    public int size() {
        Integer n = jdbc.queryForObject("select count(*) from person_face_embeddings", Integer.class);
        return n == null ? 0 : n;
    }

    /**
     * Store an embedding for one image, replacing any the same model produced before.
     *
     * <p>The vector is normalised here rather than trusted. An extractor that
     * returned unnormalised output would otherwise make every one of its faces score
     * higher or lower than the rest of the corpus, which looks like a threshold
     * problem and is not one.
     */
    @Transactional
    public UUID store(UUID mediaId, UUID suspectId, String model, float[] vector,
                      String captureSource, UUID extractedBy, String clearanceLevel) {
        float[] unit = normalise(vector);
        UUID id = UUID.randomUUID();
        jdbc.update("""
                insert into person_face_embeddings
                  (id, media_id, suspect_id, model, dimension, embedding,
                   capture_source, extracted_by, clearance_level)
                values (?, ?, ?, ?, ?, cast(? as real[]), cast(? as media_capture_source), ?,
                        cast(? as clearance_level))
                on conflict (media_id, model) do update
                   set embedding = excluded.embedding,
                       dimension = excluded.dimension,
                       capture_source = excluded.capture_source,
                       extracted_by = excluded.extracted_by,
                       clearance_level = excluded.clearance_level,
                       created_at = now()
                """,
                id, mediaId, suspectId, model, unit.length, literal(unit),
                captureSource, extractedBy, clearanceLevel);
        return id;
    }

    /** Drop every embedding for a person. Used when their images are erased. */
    @Transactional
    public int deleteForSuspect(UUID suspectId) {
        return jdbc.update("delete from person_face_embeddings where suspect_id = ?", suspectId);
    }

    // ------------------------------------------------------------------
    // Vector helpers
    // ------------------------------------------------------------------

    /** {@code {0.1,-0.2,…}} — the literal form Postgres accepts for {@code real[]}. */
    static String literal(float[] vector) {
        StringBuilder sb = new StringBuilder(vector.length * 8 + 2).append('{');
        for (int i = 0; i < vector.length; i++) {
            if (i > 0) {
                sb.append(',');
            }
            sb.append(String.format(Locale.ROOT, "%.8g", vector[i]));
        }
        return sb.append('}').toString();
    }

    static float[] parseVector(String literal) {
        if (literal == null || literal.length() < 2) {
            return new float[0];
        }
        String body = literal.substring(1, literal.length() - 1);
        if (body.isEmpty()) {
            return new float[0];
        }
        String[] parts = body.split(",");
        float[] out = new float[parts.length];
        for (int i = 0; i < parts.length; i++) {
            out[i] = Float.parseFloat(parts[i].trim());
        }
        return out;
    }

    /**
     * Scale to unit length.
     *
     * <p>A zero vector is returned unchanged rather than producing NaN. It will
     * score 0 against everything, which is the correct answer for "no face was
     * found in this image" and is far better than a NaN that sorts unpredictably
     * and can land above the threshold.
     */
    static float[] normalise(float[] vector) {
        double sum = 0;
        for (float v : vector) {
            sum += (double) v * v;
        }
        double norm = Math.sqrt(sum);
        if (norm == 0 || Double.isNaN(norm)) {
            return vector.clone();
        }
        float[] out = new float[vector.length];
        for (int i = 0; i < vector.length; i++) {
            out[i] = (float) (vector[i] / norm);
        }
        return out;
    }

    /** Cosine similarity of two unit vectors — a dot product, once both are normalised. */
    static double similarity(float[] a, float[] b) {
        if (a.length == 0 || a.length != b.length) {
            return 0;
        }
        double dot = 0;
        for (int i = 0; i < a.length; i++) {
            dot += (double) a[i] * b[i];
        }
        // Clamp: floating-point error can put a self-match a hair above 1.0, and a
        // confidence of 1.0000001 in an API response looks like a bug in the model.
        return Math.max(-1, Math.min(1, dot));
    }

}
