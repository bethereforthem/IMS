package rw.gov.ims.security;

import org.springframework.security.authentication.AbstractAuthenticationToken;
import org.springframework.security.core.GrantedAuthority;
import org.springframework.security.core.authority.SimpleGrantedAuthority;

import java.util.Collection;
import java.util.List;

/**
 * Authentication holding the decoded {@link AuthPayload}.
 *
 * <p>Authorities are published in two forms so both styles of check work in
 * {@code @PreAuthorize}: {@code ROLE_<role>} for {@code hasRole()}, and the raw
 * permission strings ({@code suspects:read}) for {@code hasAuthority()}. The
 * permission strings are the ones the codebase actually reasons in.
 */
public class ImsAuthenticationToken extends AbstractAuthenticationToken {

    private final AuthPayload principal;

    public ImsAuthenticationToken(AuthPayload principal) {
        super(buildAuthorities(principal));
        this.principal = principal;
        setAuthenticated(true);
    }

    private static Collection<GrantedAuthority> buildAuthorities(AuthPayload payload) {
        java.util.List<GrantedAuthority> authorities = new java.util.ArrayList<>();
        if (payload.role() != null) {
            authorities.add(new SimpleGrantedAuthority("ROLE_" + payload.role()));
        }
        for (String permission : Rbac.PERMISSIONS.getOrDefault(payload.role(), java.util.Set.of())) {
            authorities.add(new SimpleGrantedAuthority(permission));
        }
        return List.copyOf(authorities);
    }

    @Override
    public Object getCredentials() {
        return null;
    }

    @Override
    public AuthPayload getPrincipal() {
        return principal;
    }

    @Override
    public String getName() {
        return principal.badgeNumber();
    }
}
