package rw.gov.ims.service.auth;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import rw.gov.ims.domain.Alert;
import rw.gov.ims.domain.SecurityIncident;
import rw.gov.ims.repository.AlertRepository;
import rw.gov.ims.repository.SecurityIncidentRepository;
import rw.gov.ims.service.auth.GeoIpService.GeoInfo;

import java.util.Map;
import java.util.UUID;

/**
 * Persists an intrusion finding as an incident plus its paired alert.
 *
 * <p>Separate from {@link IntrusionDetectionService} so {@link Propagation#REQUIRES_NEW}
 * actually applies — a transactional call between two methods of the same bean goes
 * through neither the proxy nor the annotation. Each finding therefore commits on its
 * own, and one failing check cannot roll back the others.
 *
 * <p>The alert insert writes {@code source_tag}, {@code title} and {@code message},
 * all NOT NULL. The previous implementation wrote {@code type}, {@code description}
 * and {@code source_institution} — none of which exist on this table — so the whole
 * statement was rejected and no intrusion alert was ever created.
 */
@Service
public class SecurityIncidentRecorder {

    private static final Logger log = LoggerFactory.getLogger(SecurityIncidentRecorder.class);

    private final SecurityIncidentRepository incidentRepository;
    private final AlertRepository alertRepository;
    private final ObjectMapper objectMapper;

    public SecurityIncidentRecorder(SecurityIncidentRepository incidentRepository,
                                    AlertRepository alertRepository,
                                    ObjectMapper objectMapper) {
        this.incidentRepository = incidentRepository;
        this.alertRepository = alertRepository;
        this.objectMapper = objectMapper;
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW)
    public UUID record(String incidentType,
                       String severity,
                       IntrusionDetectionService.LoginContext ctx,
                       String description,
                       Map<String, Object> rawData,
                       boolean autoBlocked) {
        try {
            GeoInfo geo = ctx.geo();

            Alert alert = new Alert();
            alert.setSeverity(severity);
            alert.setSourceTag("SYSTEM_ALERT");
            alert.setTitle("🚨 IDS Alert: " + incidentType.replace('_', ' '));
            alert.setMessage("[" + (ctx.institution() == null ? "SYSTEM" : ctx.institution()) + "] "
                    + description);
            alert.setRequiresAction(SecurityIncident.SEVERITY_CRITICAL.equals(severity));
            alert.setRead(false);
            Alert savedAlert = alertRepository.save(alert);

            SecurityIncident incident = new SecurityIncident();
            incident.setIncidentType(incidentType);
            incident.setSeverity(severity);
            incident.setUserId(ctx.userId());
            incident.setSessionId(ctx.sessionId());
            incident.setBadgeNumber(ctx.badgeNumber());
            incident.setFullName(ctx.fullName());
            incident.setInstitution(ctx.institution());
            incident.setIpAddress(ctx.ipAddress());
            incident.setCountryCode(geo == null ? null : geo.countryCode());
            incident.setCountryName(geo == null ? null : geo.countryName());
            incident.setCity(geo == null ? null : geo.city());
            incident.setDescription(description);
            incident.setRawData(rawData == null ? null : objectMapper.valueToTree(rawData));
            incident.setAutoBlocked(autoBlocked);
            incident.setAlertId(savedAlert.getId());

            return incidentRepository.save(incident).getId();
        } catch (RuntimeException e) {
            log.error("[IDS] failed to create incident {}: {}", incidentType, e.getMessage());
            return null;
        }
    }
}
