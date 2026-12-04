package rw.gov.ims.dto;

import com.fasterxml.jackson.annotation.JsonProperty;
import io.swagger.v3.oas.annotations.media.Schema;

import java.util.List;

/**
 * Envelope for list endpoints.
 *
 * <p>The item key varies by endpoint ({@code suspects}, {@code cases}, …) because the
 * clients read it by name, so each controller wraps with its own record rather than
 * sharing a generic {@code items} field. This type carries the paging half that every
 * one of them has in common.
 */
@Schema(description = "Paging metadata accompanying a list response.")
public record PagedResponse<T>(
        List<T> items,
        long total,
        int page,
        @JsonProperty("page_size") int pageSize) {
}
