package rw.gov.ims.service.identity;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.config.ImsProperties;
import rw.gov.ims.domain.Suspect;
import rw.gov.ims.repository.SuspectRepository;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.security.Rbac;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * Proposes who a face might be. Never decides.
 *
 * <h2>The contract, and why it is absolute</h2>
 * <p>This service returns <b>candidates</b>. It never returns an identification, it
 * never writes a subject onto a record, and it never raises an alert. The officer
 * looking at the person and at the proposed photographs makes the call, and
 * {@link IdentityVerificationService#confirm} records <em>that</em> — the
 * confirmation is the evidence, the similarity score is not.
 *
 * <p>The reason is not squeamishness about biometrics. It is that a face match is a
 * probabilistic claim being used to justify a physical act against a specific human
 * being, and the error is invisible to the person making it: an officer shown "97%
 * — Jean Bosco Habimana, WANTED" has no way to tell a correct match from the one in
 * ten thousand that is not, and every incentive to act on it. Returning a short list
 * of faces and requiring the officer to say "yes, that is him" puts the judgement
 * where the information is — in front of the person.
 *
 * <p>Nothing downstream may treat a score as a finding. {@code intelligence_events},
 * alerts and the clearance check all key on a <em>confirmed</em> subject id.
 *
 * <h2>Threshold</h2>
 * <p>{@code ims.identity.face-match-threshold}, defaulting to
 * {@link ImsProperties#DEFAULT_FACE_MATCH_THRESHOLD}. The false-match rate it is
 * designed to, and why it errs strict, is documented on {@link ImsProperties.Identity}.
 *
 * <h2>What a caller can and cannot learn</h2>
 * <p>The corpus is filtered by the caller's clearance in SQL before anything is
 * scored, so a face match cannot surface a person whose file the officer could not
 * have opened. Below-threshold scores are not returned at all — not as a number, not
 * as a count — because "your face is 0.61 similar to somebody classified above you"
 * is a disclosure with no operational use.
 */
@Service
public class FaceMatchService {

    private static final Logger log = LoggerFactory.getLogger(FaceMatchService.class);

    private final ImsProperties properties;
    private final FaceEmbeddingStore embeddings;
    private final SuspectRepository suspects;

    public FaceMatchService(ImsProperties properties, FaceEmbeddingStore embeddings,
                            SuspectRepository suspects) {
        this.properties = properties;
        this.embeddings = embeddings;
        this.suspects = suspects;
    }

    /**
     * One proposed person.
     *
     * @param similarity cosine similarity, 0-1, of the probe against this stored face
     * @param confirmed  always false here. A candidate becomes a record only through
     *                   {@link IdentityVerificationService#confirm}.
     */
    public record Candidate(UUID suspectId,
                            UUID mediaId,
                            String imsReference,
                            String fullName,
                            String status,
                            Integer threatLevel,
                            double similarity,
                            boolean confirmed) {
    }

    /**
     * @param candidates ordered best-first, capped, and never longer than one
     *                   screen — see {@link ImsProperties.Identity#getFaceMatchMaxCandidates}
     * @param corpusSize how many faces were compared, so an empty result can be told
     *                   apart from an empty corpus. "No match against 0 stored faces"
     *                   is not evidence of anything and must not read as if it were.
     */
    public record Result(List<Candidate> candidates,
                         int corpusSize,
                         double threshold,
                         String model,
                         boolean corpusAvailable) {

        public boolean anyProposed() {
            return !candidates.isEmpty();
        }
    }

    /**
     * Score a probe embedding against the corpus the caller may see.
     *
     * <p>The probe is a vector, not an image. Extraction runs on the capture device
     * (the officer's phone); this service never receives a photograph to match and
     * never runs a model. That is what "face matching runs server-side or on-device"
     * resolves to here — extraction on-device, comparison server-side, and the corpus
     * never leaving the server in either direction.
     */
    @Transactional(readOnly = true)
    public Result match(AuthPayload user, float[] probe) {
        ImsProperties.Identity cfg = properties.getIdentity();

        if (probe == null || probe.length == 0) {
            throw ApiException.badRequest("No face embedding supplied");
        }
        if (probe.length != cfg.getFaceEmbeddingDimension()) {
            // A wrong-length vector is a mismatched extractor build, not a bad face.
            // Scoring it would silently compare against nothing and report "clear".
            throw ApiException.badRequest(
                    "Embedding must have " + cfg.getFaceEmbeddingDimension()
                            + " dimensions; received " + probe.length);
        }

        if (!embeddings.tableExists()) {
            log.warn("[face-match] person_face_embeddings absent — apply "
                    + "database/identity_p11_migration.sql");
            return new Result(List.of(), 0, cfg.getFaceMatchThreshold(),
                    cfg.getFaceModel(), false);
        }

        List<FaceEmbeddingStore.StoredFace> corpus = embeddings.corpus(
                cfg.getFaceModel(), cfg.getFaceEmbeddingDimension(),
                Rbac.allowedClearances(user.clearance()));

        float[] unit = FaceEmbeddingStore.normalise(probe);

        // Best score per PERSON, not per image. Somebody with six photographs on file
        // would otherwise occupy the whole candidate list and push a genuine second
        // possibility off the end of it.
        Map<UUID, FaceEmbeddingStore.StoredFace> bestFace = new LinkedHashMap<>();
        Map<UUID, Double> bestScore = new LinkedHashMap<>();
        for (FaceEmbeddingStore.StoredFace face : corpus) {
            double score = FaceEmbeddingStore.similarity(unit, face.vector());
            if (score < cfg.getFaceMatchThreshold()) {
                continue;
            }
            Double current = bestScore.get(face.suspectId());
            if (current == null || score > current) {
                bestScore.put(face.suspectId(), score);
                bestFace.put(face.suspectId(), face);
            }
        }

        List<Candidate> scored = new ArrayList<>();
        for (Map.Entry<UUID, Double> entry : bestScore.entrySet()) {
            Suspect s = suspects.findById(entry.getKey()).orElse(null);
            if (s == null) {
                continue;
            }
            scored.add(new Candidate(
                    s.getId(),
                    bestFace.get(entry.getKey()).mediaId(),
                    s.getImsReference(),
                    s.getFullName(),
                    s.getStatus(),
                    s.getThreatLevel(),
                    round(entry.getValue()),
                    false));
        }

        List<Candidate> candidates = scored.stream()
                .sorted(byScoreDesc())
                .limit(Math.max(1, cfg.getFaceMatchMaxCandidates()))
                .toList();

        return new Result(List.copyOf(candidates), corpus.size(),
                cfg.getFaceMatchThreshold(), cfg.getFaceModel(), true);
    }

    /** Four places is past any meaningful precision and keeps the response readable. */
    private static double round(double v) {
        return Math.round(v * 10_000d) / 10_000d;
    }

    /**
     * The response shape, with the contract stated in the payload itself.
     *
     * <p>{@code identified} is always false and is present precisely so that no
     * client has to infer it from the absence of a field. A client that adds
     * "if candidates.length === 1, it's him" is the failure mode this guards against,
     * and it is much harder to write that line against a response that says
     * {@code "identified": false, "requires_human_confirmation": true}.
     */
    public Map<String, Object> describe(Result result) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("identified", false);
        out.put("requires_human_confirmation", true);
        out.put("candidates", result.candidates().stream().map(c -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("suspect_id", c.suspectId());
            m.put("media_id", c.mediaId());
            m.put("ims_reference", c.imsReference());
            m.put("full_name", c.fullName());
            m.put("status", c.status());
            m.put("threat_level", c.threatLevel());
            m.put("similarity", c.similarity());
            m.put("confirmed", c.confirmed());
            return m;
        }).toList());
        out.put("candidate_count", result.candidates().size());
        out.put("corpus_size", result.corpusSize());
        out.put("corpus_available", result.corpusAvailable());
        out.put("threshold", result.threshold());
        out.put("model", result.model());
        return out;
    }

    /** Ordering helper kept explicit so the tiebreak above cannot be "simplified" away. */
    static Comparator<Candidate> byScoreDesc() {
        return Comparator.comparingDouble(Candidate::similarity).reversed()
                .thenComparing(c -> c.suspectId().toString());
    }
}
