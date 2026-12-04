package rw.gov.ims.intel.registry;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import rw.gov.ims.domain.PersonProfile;
import rw.gov.ims.domain.Suspect;
import rw.gov.ims.intel.Identity;
import rw.gov.ims.intel.MissingTable;
import rw.gov.ims.intel.RefreshingCache;
import rw.gov.ims.repository.PersonProfileRepository;
import rw.gov.ims.repository.SuspectRepository;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/**
 * Builds and caches the {@link Roster}.
 *
 * <p>Same caching policy as the source index, for the same reason: the roster scan is far
 * too slow to run on a request thread, so {@link RefreshingCache} serves the copy it has
 * and rebuilds behind it, and a transient failure keeps the previous roster rather than
 * ending an investigation.
 *
 * <p>Ported from {@code web/src/lib/intel/registry.ts}.
 */
@Service
public class RosterService {

    private static final Logger log = LoggerFactory.getLogger(RosterService.class);

    /** Five minutes — see the note on {@code SourceIndexService.TTL_MS}. */
    private static final long TTL_MS = 300_000;
    private static final int ROSTER_LIMIT = 5000;

    private final SuspectRepository suspects;
    private final PersonProfileRepository profiles;
    private final TransactionTemplate readOnlyTx;
    private final RefreshingCache<Roster> cache;

    private volatile boolean profilesMissingWarned;

    public RosterService(SuspectRepository suspects,
                         PersonProfileRepository profiles,
                         PlatformTransactionManager transactionManager) {
        this.suspects = suspects;
        this.profiles = profiles;

        // See SourceIndexService: an annotation on a method the cache invokes through a
        // Supplier never reaches the transaction proxy.
        this.readOnlyTx = new TransactionTemplate(transactionManager);
        this.readOnlyTx.setReadOnly(true);

        this.cache = new RefreshingCache<>("registry", TTL_MS, this::build, Roster::new);
    }

    /** Build the first roster at startup, so no operator's request is the one that waits. */
    @EventListener(ApplicationReadyEvent.class)
    public void prime() {
        cache.prime();
    }

    public Roster get() {
        return cache.get();
    }

    public void invalidate() {
        cache.invalidate();
    }

    protected Roster build() {
        Roster roster = readOnlyTx.execute(status -> scan());
        roster.sealAt(System.currentTimeMillis());
        return roster;
    }

    private Roster scan() {
        Roster roster = new Roster();

        Map<String, PersonProfile> profilesById = loadProfiles(roster);

        for (Suspect s : suspects.loadRoster(ROSTER_LIMIT)) {
            RosterEntry entry = new RosterEntry();
            entry.setId(s.getId().toString());
            entry.setFullName(s.getFullName() == null ? "" : s.getFullName().trim());
            entry.setNameKey(Identity.nameKey(s.getFullName()));
            entry.setNationalIdHash(s.getNationalIdHash());
            entry.setPassportNumber(s.getPassportNumber() == null
                    ? null : s.getPassportNumber().toUpperCase(Locale.ROOT));
            entry.setImsReference(s.getImsReference());
            entry.setOwningInstitution(s.getOwningInstitution());
            entry.setClearanceLevel(s.getClearanceLevel());
            entry.setStatus(s.getStatus());
            entry.setAliases(s.getAliases() == null ? List.of() : List.of(s.getAliases()));
            entry.setPlates(new ArrayList<>(Identity.extractPlates(s.getNotes())));
            entry.setPhones(new ArrayList<>(Identity.extractPhones(s.getNotes())));
            entry.setProfile(profilesById.get(entry.getId()));

            roster.add(entry);

            // Contact details from the civil profile, normalised exactly the way a typed
            // query is normalised so the two always agree.
            PersonProfile profile = entry.getProfile();
            if (profile != null) {
                for (String raw : new String[]{profile.getTelephone(), profile.getAlternativeContact()}) {
                    String phone = Identity.normalizePhone(raw);
                    if (phone != null && !entry.getPhones().contains(phone)) {
                        entry.getPhones().add(phone);
                        roster.indexPhone(phone, entry);
                    }
                }
                String email = Identity.normalizeEmail(profile.getEmail());
                if (email != null) {
                    roster.indexEmail(email, entry);
                }
            }
        }

        return roster;
    }

    /** Load every civil profile, tolerating the table not existing yet. */
    private Map<String, PersonProfile> loadProfiles(Roster roster) {
        Map<String, PersonProfile> byId = new HashMap<>();
        try {
            for (PersonProfile p : profiles.loadRoster(ROSTER_LIMIT)) {
                byId.put(p.getSuspectId().toString(), p);
            }
            roster.setProfilesAvailable(true);
        } catch (RuntimeException e) {
            if (MissingTable.is(e)) {
                if (!profilesMissingWarned) {
                    profilesMissingWarned = true;
                    log.warn("[intel/registry] person_profiles is missing — telephone, email and "
                            + "address search will not reach registry persons. Apply "
                            + "database/person_profile_migration.sql, then run "
                            + "node scripts/enrich-persons.js");
                }
            } else {
                log.error("[intel/registry] person_profiles load failed", e);
            }
            roster.setProfilesAvailable(false);
        }
        return byId;
    }
}
