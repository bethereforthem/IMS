package rw.gov.ims.web;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import rw.gov.ims.common.ApiException;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.service.PreferenceService;

/**
 * The caller's own UI preferences.
 *
 * <p>Authenticated but not permission-gated, and always keyed by the token's user id
 * rather than anything in the body — so one account can neither read nor write another's
 * row, and the roles holding the fewest grants are not locked out of their own theme.
 */
@RestController
@RequestMapping("/api/v1/me")
@Tag(name = "Preferences", description = "The signed-in operator's UI preferences.")
public class PreferenceController {

    private final PreferenceService preferences;

    public PreferenceController(PreferenceService preferences) {
        this.preferences = preferences;
    }

    @GetMapping("/preferences")
    @Operation(summary = "Read my preferences",
            description = """
                    The caller's stored theme and settings.

                    `persisted` reports whether the preferences table is available. When
                    false the response is still a success with a null theme: the optional
                    `user_preferences` migration has not been applied, the theme lives in
                    browser storage only, and an unapplied migration must not make the
                    dashboards look broken.""")
    @ApiResponses({@ApiResponse(responseCode = "200", description = "The caller's preferences")})
    public PreferenceService.Preferences get(@AuthenticationPrincipal AuthPayload user) {
        return preferences.get(user);
    }

    public record ThemeRequest(String theme) {
    }

    @PatchMapping("/preferences")
    @Operation(summary = "Set my theme",
            description = """
                    Upserts the caller's theme. Must be one of `light`, `dark` or
                    `system`.

                    As with the read, `persisted=false` means the value was accepted but
                    only client-side storage is holding it.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Accepted; check `persisted`"),
            @ApiResponse(responseCode = "400", description = "Missing or unrecognised theme")
    })
    public PreferenceService.Saved setTheme(@AuthenticationPrincipal AuthPayload user,
                                            @RequestBody(required = false) ThemeRequest body) {
        if (body == null) {
            throw ApiException.badRequest("theme must be one of: light, dark, system");
        }
        return preferences.setTheme(user, body.theme());
    }
}
