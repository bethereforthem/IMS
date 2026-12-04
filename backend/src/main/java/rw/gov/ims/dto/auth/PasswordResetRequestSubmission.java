package rw.gov.ims.dto.auth;

import com.fasterxml.jackson.annotation.JsonProperty;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

/**
 * A locked-out operator identifying themselves to an administrator.
 *
 * <p>Nothing here is trusted, and nothing here is checked against the register. The form
 * is a note to a human, and these five fields are the five things that human needs in
 * order to decide whether the person on the other end is real:
 *
 * <ul>
 *   <li><b>name and institution</b> — who to look for, and whose chain of command to ask</li>
 *   <li><b>badge number</b> — which account, and the only field the server resolves</li>
 *   <li><b>e-mail</b> — checked against the address held on the account, by the
 *       administrator's eye rather than by code; a mismatch is the single loudest signal
 *       that the request is not genuine</li>
 *   <li><b>phone</b> — how the identity actually gets verified. Everything above can be
 *       looked up or guessed by someone who has met the officer; a voice on a number that
 *       the institution already has on file cannot be, which is why this field is
 *       mandatory rather than optional</li>
 * </ul>
 *
 * <p>Validation is deliberately loose — presence and length, and an {@code @Email} shape
 * because a typo'd address is a request that cannot be answered. No pattern is imposed on
 * the badge or the phone: a person who has just been locked out of a national security
 * system should not also be argued with by a regex, and every value is going to be read
 * by a human who is about to pick up the telephone.
 */
public record PasswordResetRequestSubmission(

        @JsonProperty("full_name")
        @NotBlank(message = "is required")
        @Size(min = 2, max = 120, message = "must be between 2 and 120 characters")
        String fullName,

        @NotBlank(message = "is required")
        @Size(min = 2, max = 120, message = "must be between 2 and 120 characters")
        String institution,

        @JsonProperty("badge_number")
        @NotBlank(message = "is required")
        @Size(min = 3, max = 60, message = "must be between 3 and 60 characters")
        String badgeNumber,

        @NotBlank(message = "is required")
        @Email(message = "must be a valid e-mail address")
        @Size(max = 160, message = "must be at most 160 characters")
        String email,

        @NotBlank(message = "is required")
        @Size(min = 7, max = 40, message = "must be between 7 and 40 characters")
        String phone) {
}
