package rw.gov.ims.config;

import org.junit.jupiter.api.Test;

import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;

class DataResidencyGuardTest {

    private static final Set<String> LOCAL = Set.of("localhost", "127.0.0.1", "::1");

    @Test
    void theLocalDatabaseIsAccepted() {
        assertThat(DataResidencyGuard.check(
                DataResidencyGuard.hostOf("jdbc:postgresql://localhost:5433/ims_db?stringtype=unspecified"), LOCAL)).isNull();
    }

    @Test
    void supabaseIsRefusedEvenIfSomeoneAllowsIt() {
        String host = DataResidencyGuard.hostOf(
                "jdbc:postgresql://aws-1-eu-central-1.pooler.supabase.com:5432/postgres?sslmode=require");
        assertThat(host).isEqualTo("aws-1-eu-central-1.pooler.supabase.com");
        assertThat(DataResidencyGuard.check(host, Set.of(host))).contains("outside Rwanda");
    }

    @Test
    void anUnlistedHostIsRefusedAndAListedOneAccepted() {
        assertThat(DataResidencyGuard.check("10.20.0.5", LOCAL)).contains("not an approved host");
        assertThat(DataResidencyGuard.check("10.20.0.5", Set.of("10.20.0.5"))).isNull();
    }

    @Test
    void aMissingUrlIsRefused() {
        assertThat(DataResidencyGuard.check(DataResidencyGuard.hostOf(""), LOCAL)).isNotNull();
        assertThat(DataResidencyGuard.check(DataResidencyGuard.hostOf("not-a-url"), LOCAL)).isNotNull();
    }
}
