package rw.gov.ims.web;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.security.SecurityRequirement;
import io.swagger.v3.oas.annotations.security.SecurityRequirements;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import rw.gov.ims.common.RequestContext;
import rw.gov.ims.dto.auth.ChangePasswordRequest;
import rw.gov.ims.dto.auth.LoginRequest;
import rw.gov.ims.dto.auth.PasswordResetRequestSubmission;
import rw.gov.ims.dto.auth.RefreshRequest;
import rw.gov.ims.dto.auth.TokenResponse;
import rw.gov.ims.dto.auth.VerifyOtpRequest;
import rw.gov.ims.security.AuthPayload;
import rw.gov.ims.service.auth.AuthService;
import rw.gov.ims.service.auth.PasswordResetRequestService;

import java.util.Map;

@RestController
@RequestMapping("/api/v1/auth")
@Tag(name = "Authentication", description = "Sign-in, token rotation and sign-out.")
public class AuthController {

    private final AuthService authService;
    private final PasswordResetRequestService passwordResetRequests;

    public AuthController(AuthService authService,
                          PasswordResetRequestService passwordResetRequests) {
        this.authService = authService;
        this.passwordResetRequests = passwordResetRequests;
    }

    @PostMapping("/login")
    @SecurityRequirements   // public
    @Operation(summary = "Sign in with badge and password",
            description = """
                    Returns an access token (8h) and a refresh token (7d).

                    An unknown badge and a wrong password produce the same 401 and the same
                    message — the response never reveals which was wrong. A locked account
                    and an administrative lockdown are reported distinctly, but only after
                    the password has been verified.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Authenticated"),
            @ApiResponse(responseCode = "401", description = "Invalid credentials"),
            @ApiResponse(responseCode = "403", description = "Account locked, or sign-in is under an administrative lockdown")
    })
    public TokenResponse login(@Valid @RequestBody LoginRequest request, HttpServletRequest http) {
        return authService.login(request, RequestContext.from(http), http.getHeader("User-Agent"));
    }

    @PostMapping("/refresh")
    @SecurityRequirements   // public — the refresh token is the credential
    @Operation(summary = "Rotate an expiring token pair",
            description = """
                    Refresh tokens are single-use: the presented session is revoked and a new
                    one issued. Presenting the same refresh token twice fails, which is what
                    makes token theft detectable.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "New token pair issued"),
            @ApiResponse(responseCode = "401", description = "Refresh token invalid, expired, revoked or already used"),
            @ApiResponse(responseCode = "403", description = "Account inactive or locked")
    })
    public TokenResponse refresh(@Valid @RequestBody RefreshRequest request, HttpServletRequest http) {
        return authService.refresh(request.refreshToken(), RequestContext.from(http));
    }

    @PostMapping("/verify-otp")
    @SecurityRequirements   // public — the step token is the credential
    @Operation(summary = "Complete a multi-factor sign-in",
            description = "Exchanges the short-lived step token plus a one-time code for a full token pair.")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Authenticated"),
            @ApiResponse(responseCode = "401", description = "Step token or code invalid or expired")
    })
    public TokenResponse verifyOtp(@Valid @RequestBody VerifyOtpRequest request, HttpServletRequest http) {
        return authService.verifyOtp(request, RequestContext.from(http), http.getHeader("User-Agent"));
    }

    @PostMapping("/password-reset-request")
    @SecurityRequirements   // public — the caller is by definition locked out
    @Operation(summary = "Ask an administrator to reset a forgotten password",
            description = """
                    Files a request for a human to act on. **Resets nothing, sends no link
                    and issues no token**, and there is no endpoint that turns one of these
                    into a credential change.

                    That is deliberate. The conventional emailed reset link would make a
                    compromised mailbox equivalent to a compromised account on a system
                    holding classified material, with nobody in the loop. Instead a system
                    administrator receives the request, verifies the person by telephone on
                    a number the institution already holds, and then resets the credential
                    through `POST /admin/users/{id}/reset`.

                    **The response is identical in every case** — real badge, unknown badge,
                    duplicate, or dropped for flooding. This form takes a badge number from
                    anyone with a browser, so any variation in its reply would make it a
                    badge-number oracle that needs no password guess to operate. The badge
                    lookup runs on every path for the same reason, so the timing cannot be
                    read either.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Request received (says nothing about whether the account exists)"),
            @ApiResponse(responseCode = "400", description = "A required field is missing or malformed")
    })
    public Map<String, Object> requestPasswordReset(
            @Valid @RequestBody PasswordResetRequestSubmission request, HttpServletRequest http) {
        return passwordResetRequests.submit(request, RequestContext.from(http));
    }

    @PostMapping("/logout")
    @SecurityRequirement(name = "bearerAuth")
    @Operation(summary = "Revoke the current session",
            description = """
                    Revocation takes effect within the session-cache TTL across every instance,
                    so the token stops working rather than merely being discarded by the client.""")
    public ResponseEntity<Map<String, String>> logout(@AuthenticationPrincipal AuthPayload user,
                                                      HttpServletRequest http) {
        authService.logout(user, RequestContext.from(http));
        return ResponseEntity.ok(Map.of("message", "Logged out successfully"));
    }

    @PostMapping("/change-password")
    @SecurityRequirement(name = "bearerAuth")
    @Operation(summary = "Change your own password",
            description = """
                    Takes `current_password` and `new_password`.

                    This is what makes the temporary password issued with a new account
                    safe to send by e-mail: the holder can replace it themselves, without
                    an administrator — who would otherwise know the replacement too.

                    The current password is required even though the caller is already
                    authenticated. Without it an unattended workstation is a complete
                    account takeover, since the attacker could lock the real holder out.

                    The new password must be at least 8 characters, must differ from the
                    current one, and may not be the standard temporary password.

                    Every other session of this account is revoked; the caller's own
                    survives, so changing your password does not sign you out.""")
    @ApiResponses({
            @ApiResponse(responseCode = "200", description = "Changed, with the number of other sessions revoked"),
            @ApiResponse(responseCode = "400", description = "New password too short, unchanged, or the standard temporary one"),
            @ApiResponse(responseCode = "401", description = "The current password is not correct")
    })
    public Map<String, Object> changePassword(@AuthenticationPrincipal AuthPayload user,
                                              @Valid @RequestBody ChangePasswordRequest request,
                                              HttpServletRequest http) {
        return authService.changePassword(user, request, RequestContext.from(http));
    }
}
