package rw.gov.ims.service;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.domain.PolicyDocument;
import rw.gov.ims.domain.User;
import rw.gov.ims.domain.UserPolicyAcceptance;
import rw.gov.ims.repository.PolicyDocumentRepository;
import rw.gov.ims.repository.UserPolicyAcceptanceRepository;
import rw.gov.ims.repository.UserRepository;
import rw.gov.ims.security.AuthPayload;

import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;

/**
 * Policy publication and the acceptance gate.
 *
 * <p>Two audiences share one table. Operators see only what they have yet to accept;
 * administrators see every version ever issued along with how many people accepted it.
 *
 * <p>Publishing is versioned rather than destructive — see {@link PolicyDocument}. The
 * deactivate-then-insert pair in {@link #publish} is therefore the one operation here
 * that must be atomic: a crash between the two halves would leave a policy type with no
 * active version, and every operator locked behind a gate with nothing to accept.
 */
@Service
public class PolicyService {

    /**
     * Mirrors the check the Next.js route performed. Kept as an explicit allow-list
     * rather than an enum because the column is free text in the live schema, and a
     * value outside this set would pass the database and then never be rendered.
     */
    private static final Set<String> VALID_TYPES = Set.of(
            "TERMS_OF_SERVICE", "PRIVACY_POLICY", "SECURITY_POLICY", "LOCATION_SHARING_POLICY");

    private static final int ACCEPTANCE_HISTORY_LIMIT = 100;

    private final PolicyDocumentRepository policies;
    private final UserPolicyAcceptanceRepository acceptances;
    private final UserRepository users;
    private final AuditService audit;

    public PolicyService(PolicyDocumentRepository policies,
                         UserPolicyAcceptanceRepository acceptances,
                         UserRepository users,
                         AuditService audit) {
        this.policies = policies;
        this.acceptances = acceptances;
        this.users = users;
        this.audit = audit;
    }

    // ── Operator-facing ──────────────────────────────────────────────────────

    public record PendingPolicy(UUID id,
                                String policy_type,
                                int version,
                                String title,
                                String summary,
                                String content,
                                LocalDate effective_date) {
    }

    public record Pending(List<PendingPolicy> pending,
                          boolean all_accepted,
                          int total_policies,
                          int accepted_count) {
    }

    /**
     * The active policies this caller has not yet accepted.
     *
     * <p>Returns {@code all_accepted} on an empty estate too: with no active policies
     * there is nothing to gate on, and reporting otherwise would strand every operator
     * on the acceptance screen.
     */
    @Transactional(readOnly = true)
    public Pending pending(AuthPayload user) {
        List<PolicyDocument> active = policies.findByActiveTrueOrderByPolicyTypeAsc();
        if (active.isEmpty()) {
            return new Pending(List.of(), true, 0, 0);
        }

        List<UUID> acceptedIds = acceptances.findByUserId(user.userId()).stream()
                .map(UserPolicyAcceptance::getPolicyDocumentId)
                .toList();

        List<PendingPolicy> outstanding = active.stream()
                .filter(p -> !acceptedIds.contains(p.getId()))
                .map(p -> new PendingPolicy(p.getId(), p.getPolicyType(), p.getVersion(),
                        p.getTitle(), p.getSummary(), p.getContent(), p.getEffectiveDate()))
                .toList();

        // Count only acceptances that match a currently-active document. A user who
        // accepted v1 of a since-superseded policy has an acceptance row, but it must
        // not count toward clearing today's gate.
        int acceptedActive = active.size() - outstanding.size();

        return new Pending(outstanding, outstanding.isEmpty(), active.size(), acceptedActive);
    }

    public record Accepted(int accepted, List<String> policy_types) {
    }

    /**
     * Record acceptance of the given documents.
     *
     * <p>The submitted IDs are re-read and filtered to active documents rather than
     * trusted: the endpoint is authenticated but the body is not, and accepting an
     * arbitrary or superseded ID would forge a legal record.
     *
     * <p>Identity and device columns are copied onto each row — see
     * {@link UserPolicyAcceptance} for why the denormalisation is deliberate.
     */
    @Transactional
    public Accepted accept(AuthPayload user, List<UUID> policyIds, RequestContext ctx) {
        if (policyIds == null || policyIds.isEmpty()) {
            throw ApiException.badRequest("policy_ids array is required");
        }

        List<PolicyDocument> valid = policies.findAllById(policyIds).stream()
                .filter(PolicyDocument::isActive)
                .toList();
        if (valid.isEmpty()) {
            throw ApiException.badRequest("No valid active policies found for provided IDs");
        }

        for (PolicyDocument policy : valid) {
            // The live table carries a unique constraint on (user_id, policy_document_id).
            // Re-accepting is a no-op rather than an error: the acceptance screen can be
            // submitted twice by a double tap, and that is not a failure worth surfacing.
            if (acceptances.existsByUserIdAndPolicyDocumentId(user.userId(), policy.getId())) {
                continue;
            }
            UserPolicyAcceptance row = new UserPolicyAcceptance();
            row.setUserId(user.userId());
            row.setPolicyDocumentId(policy.getId());
            row.setPolicyType(policy.getPolicyType());
            row.setPolicyVersion(policy.getVersion());
            row.setBadgeNumber(user.badgeNumber());
            row.setFullName(user.fullName());
            row.setInstitution(user.institution());
            row.setRole(user.role());
            if (ctx != null) {
                row.setIpAddress(ctx.ipAddress());
                row.setDeviceInfo(ctx.deviceInfo());
                row.setGpsLat(ctx.gpsLat());
                row.setGpsLng(ctx.gpsLng());
            }
            acceptances.save(row);
        }

        // Embedded in the JWT at next sign-in so the gate is skipped without a query.
        users.findById(user.userId()).ifPresent(u -> {
            u.setHasAcceptedPolicies(true);
            users.save(u);
        });

        List<String> types = valid.stream().map(PolicyDocument::getPolicyType).toList();
        audit.event("POLICY_ACCEPTANCE", "CREATE")
                .actor(user)
                .target("policy_documents", valid.get(0).getId())
                .after(Map.of("accepted_policy_ids", valid.stream().map(PolicyDocument::getId).toList(),
                        "types", types))
                .context(ctx)
                .save();

        return new Accepted(valid.size(), types);
    }

    // ── Administrative ───────────────────────────────────────────────────────

    public record PolicyView(UUID id,
                             String policy_type,
                             int version,
                             String title,
                             String summary,
                             String content,
                             boolean is_active,
                             LocalDate effective_date,
                             UUID created_by,
                             String created_by_name,
                             OffsetDateTime created_at,
                             OffsetDateTime updated_at,
                             long acceptance_count) {
    }

    public record PolicyList(List<PolicyView> policies, int total) {
    }

    /**
     * Every version ever issued, newest first within each type, with acceptance counts.
     *
     * <p>Counts are gathered per document rather than by loading the acceptance table
     * and grouping in memory — the Next.js route selected every row in
     * {@code user_policy_acceptances} to build the same map, which grows without bound.
     */
    @Transactional(readOnly = true)
    public PolicyList list() {
        List<PolicyDocument> all = policies.findByOrderByPolicyTypeAscVersionDesc();
        List<PolicyView> views = all.stream()
                .map(p -> toView(p, acceptances.countByPolicyDocumentId(p.getId())))
                .toList();
        return new PolicyList(views, views.size());
    }

    public record AcceptanceView(UUID id,
                                 String full_name,
                                 String badge_number,
                                 String institution,
                                 String role,
                                 OffsetDateTime accepted_at,
                                 String ip_address,
                                 String device_info,
                                 java.math.BigDecimal gps_lat,
                                 java.math.BigDecimal gps_lng) {
    }

    public record PolicyDetail(PolicyView policy,
                               List<AcceptanceView> acceptances,
                               int acceptance_count) {
    }

    @Transactional(readOnly = true)
    public PolicyDetail get(UUID id) {
        PolicyDocument policy = policies.findById(id)
                .orElseThrow(() -> ApiException.notFound("Policy not found"));

        List<AcceptanceView> history = acceptances.findAll().stream()
                .filter(a -> id.equals(a.getPolicyDocumentId()))
                .sorted(Comparator.comparing(UserPolicyAcceptance::getAcceptedAt,
                        Comparator.nullsLast(Comparator.reverseOrder())))
                .limit(ACCEPTANCE_HISTORY_LIMIT)
                .map(a -> new AcceptanceView(a.getId(), a.getFullName(), a.getBadgeNumber(),
                        a.getInstitution(), a.getRole(), a.getAcceptedAt(), a.getIpAddress(),
                        a.getDeviceInfo(), a.getGpsLat(), a.getGpsLng()))
                .toList();

        long total = acceptances.countByPolicyDocumentId(id);
        return new PolicyDetail(toView(policy, total), history, history.size());
    }

    public record PublishRequest(String policy_type,
                                 String title,
                                 String summary,
                                 String content,
                                 LocalDate effective_date) {
    }

    /**
     * Issue the next version of a policy type and retire every earlier one.
     *
     * <p>Atomic by necessity: the deactivation and the insert must land together or a
     * type is left with no active version at all.
     */
    @Transactional
    public PolicyView publish(AuthPayload user, PublishRequest req, RequestContext ctx) {
        if (req == null || req.policy_type() == null || !VALID_TYPES.contains(req.policy_type())) {
            throw ApiException.badRequest("Invalid policy_type");
        }
        if (isBlank(req.title()) || isBlank(req.summary()) || isBlank(req.content())) {
            throw ApiException.badRequest("title, summary, and content are required");
        }

        int nextVersion = policies.highestVersion(req.policy_type()) + 1;

        List<PolicyDocument> superseded = policies.findByPolicyTypeAndActiveTrue(req.policy_type());
        for (PolicyDocument old : superseded) {
            old.setActive(false);
            old.setUpdatedAt(OffsetDateTime.now());
        }
        policies.saveAll(superseded);

        PolicyDocument row = new PolicyDocument();
        row.setPolicyType(req.policy_type());
        row.setVersion(nextVersion);
        row.setTitle(req.title());
        row.setSummary(req.summary());
        row.setContent(req.content());
        row.setActive(true);
        row.setEffectiveDate(req.effective_date() != null ? req.effective_date() : LocalDate.now());
        row.setCreatedBy(user.userId());
        row.setCreatedByName(user.fullName());
        PolicyDocument saved = policies.save(row);

        audit.event("POLICY_CREATED", "CREATE")
                .actor(user)
                .target("policy_documents", saved.getId())
                .after(Map.of("policy_type", saved.getPolicyType(), "version", nextVersion))
                .context(ctx)
                .save();

        return toView(saved, 0);
    }

    public record UpdateRequest(String title,
                                String summary,
                                String content,
                                LocalDate effective_date) {
    }

    /**
     * Amend an existing version in place.
     *
     * <p>Only presentation fields are editable, and only non-blank values are applied —
     * an omitted field leaves the stored value alone rather than nulling it. The version
     * number is never touched here: changing the text materially is what {@link #publish}
     * is for, since it forces re-acceptance.
     */
    @Transactional
    public PolicyView update(AuthPayload user, UUID id, UpdateRequest req, RequestContext ctx) {
        PolicyDocument policy = policies.findById(id)
                .orElseThrow(() -> ApiException.notFound("Policy not found"));

        Map<String, Object> before = snapshot(policy);

        if (req != null) {
            if (!isBlank(req.title())) {
                policy.setTitle(req.title());
            }
            if (!isBlank(req.summary())) {
                policy.setSummary(req.summary());
            }
            if (!isBlank(req.content())) {
                policy.setContent(req.content());
            }
            if (req.effective_date() != null) {
                policy.setEffectiveDate(req.effective_date());
            }
        }
        policy.setUpdatedAt(OffsetDateTime.now());
        PolicyDocument saved = policies.save(policy);

        audit.event("POLICY_UPDATED", "UPDATE")
                .actor(user)
                .target("policy_documents", id)
                .before(before)
                .after(snapshot(saved))
                .context(ctx)
                .save();

        return toView(saved, acceptances.countByPolicyDocumentId(id));
    }

    // ── Helpers ──────────────────────────────────────────────────────────────

    private static PolicyView toView(PolicyDocument p, long acceptanceCount) {
        return new PolicyView(p.getId(), p.getPolicyType(), p.getVersion(), p.getTitle(),
                p.getSummary(), p.getContent(), p.isActive(), p.getEffectiveDate(),
                p.getCreatedBy(), p.getCreatedByName(), p.getCreatedAt(), p.getUpdatedAt(),
                acceptanceCount);
    }

    /** Ordered so before/after audit states diff cleanly by eye. */
    private static Map<String, Object> snapshot(PolicyDocument p) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("policy_type", p.getPolicyType());
        m.put("version", p.getVersion());
        m.put("title", p.getTitle());
        m.put("summary", p.getSummary());
        m.put("content", p.getContent());
        m.put("is_active", p.isActive());
        m.put("effective_date", String.valueOf(p.getEffectiveDate()));
        return m;
    }

    private static boolean isBlank(String s) {
        return s == null || s.isBlank();
    }
}
