package rw.gov.ims.service;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.domain.User;
import rw.gov.ims.repository.CaseRepository;
import rw.gov.ims.repository.UserRepository;
import rw.gov.ims.security.AuthPayload;

import java.time.OffsetDateTime;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.UUID;

/**
 * An institution's roster, with each officer's live caseload.
 */
@Service
public class TeamService {

    /** The statuses that count as an open case for workload purposes. */
    private static final List<String> OPEN_STATUSES =
            List.of("OPEN", "UNDER_INVESTIGATION", "PROSECUTION");

    private final UserRepository users;
    private final CaseRepository cases;

    public TeamService(UserRepository users, CaseRepository cases) {
        this.users = users;
        this.cases = cases;
    }

    public record Member(UUID id,
                         @com.fasterxml.jackson.annotation.JsonProperty("badge_number") String badgeNumber,
                         @com.fasterxml.jackson.annotation.JsonProperty("full_name") String fullName,
                         String role,
                         String institution,
                         @com.fasterxml.jackson.annotation.JsonProperty("clearance_level") String clearanceLevel,
                         boolean active,
                         @com.fasterxml.jackson.annotation.JsonProperty("last_login_at") OffsetDateTime lastLoginAt,
                         @com.fasterxml.jackson.annotation.JsonProperty("active_cases") long activeCases) {
    }

    public record Roster(String institution,
                         List<Member> members,
                         @com.fasterxml.jackson.annotation.JsonProperty("total_open_cases") long totalOpenCases) {
    }

    /**
     * <p>NISS may name another institution and read its roster; for everyone else the
     * parameter is ignored and their own institution is used. Honouring it for all
     * callers would let any officer enumerate another institution's staff.
     */
    @Transactional(readOnly = true)
    public Roster roster(AuthPayload user, String requestedInstitution) {
        String institution = ("NISS".equals(user.institution())
                && requestedInstitution != null && !requestedInstitution.isBlank())
                ? requestedInstitution
                : user.institution();

        List<User> members = users.findActiveByInstitution(institution).stream()
                .sorted(Comparator.comparing(User::getBadgeNumber,
                        Comparator.nullsLast(Comparator.naturalOrder())))
                .toList();

        Map<UUID, Long> workload = cases.openCaseCountsByOfficer(institution, OPEN_STATUSES).stream()
                .collect(java.util.stream.Collectors.toMap(
                        CaseRepository.OfficerCaseload::getOfficerId,
                        CaseRepository.OfficerCaseload::getCaseCount));

        // Counted separately, not summed from the map above: unassigned open cases
        // belong to the institution's total but to no officer's column.
        long totalOpen = cases.countOpenCases(institution, OPEN_STATUSES);

        List<Member> rows = members.stream()
                .map(m -> new Member(
                        m.getId(), m.getBadgeNumber(), m.getFullName(), m.getRole(),
                        m.getInstitution(), m.getClearanceLevel(), m.isActive(),
                        m.getLastLoginAt(),
                        workload.getOrDefault(m.getId(), 0L)))
                .toList();

        return new Roster(institution, rows, totalOpen);
    }
}
