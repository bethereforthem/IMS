package rw.gov.ims.verification;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import rw.gov.ims.security.AuthPayload;

/**
 * Issue and check the verification codes printed as QR codes on exported PDFs.
 *
 * <p>{@code /api/v1/public/verify/**} is the only public path here; it is listed in
 * both {@code SecurityConfig} and {@code JwtAuthenticationFilter#shouldNotFilter},
 * which must be changed together.
 */
@RestController
@Tag(name = "Document verification", description = "QR verification of exported documents.")
public class DocumentVerificationController {

    private final DocumentVerificationService service;

    public DocumentVerificationController(DocumentVerificationService service) {
        this.service = service;
    }

    @PostMapping("/api/v1/documents/verifications")
    @Operation(summary = "Register an exported document",
            description = "Files the document in the verification registry and returns the code to print as a QR.")
    public DocumentVerificationService.Issued issue(@AuthenticationPrincipal AuthPayload user,
                                                    @RequestBody(required = false) DocumentVerificationService.IssueRequest body) {
        return service.issue(user, body);
    }

    @PostMapping("/api/v1/documents/verifications/{code}/revoke")
    @Operation(summary = "Revoke an issued document",
            description = "The issuing officer, or a holder of admin:security, marks the document as no longer valid.")
    public DocumentVerificationService.Verification revoke(@AuthenticationPrincipal AuthPayload user,
                                                           @PathVariable String code,
                                                           @RequestBody(required = false) DocumentVerificationService.RevokeRequest body) {
        return service.revoke(user, code, body);
    }

    @GetMapping("/api/v1/public/verify/{code}")
    @Operation(summary = "Verify a document (public)",
            description = "What the QR code opens. Answers only with what identifies the document, never its content.")
    public ResponseEntity<DocumentVerificationService.Verification> verify(@PathVariable String code) {
        // Never cached: a revocation must show on the very next scan.
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(service.verify(code));
    }
}
