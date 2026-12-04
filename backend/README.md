# IMS Rwanda — Spring Boot Backend

The central engine of the platform. Owns business logic, authorization, data access,
auditing and integration; the Next.js web console and both mobile clients are
presentation layers over the REST surface it exposes at `/api/v1`.

Replaces the dormant Python/FastAPI service previously in this directory (parked at
`../backend-legacy-python/` until parity is verified, then removed).

## Requirements

- **JDK 21+** (developed against Java 23)
- No Maven install needed — `./mvnw` bootstraps it

## Configuration

```bash
cp .env.example .env      # then fill in IMS_DB_* and JWT_SECRET
```

Two values are load-bearing and easy to get subtly wrong:

| Variable | Why it matters |
|---|---|
| `JWT_SECRET` | Must be **byte-identical** to `web/.env.local` → `JWT_SECRET`. It is not a new secret to generate. If it differs, every token already in circulation stops verifying and every signed-in operator is dropped at the cutover. |
| `IMS_DB_URL` | Must end with `stringtype=unspecified`. Without it, every write to a Postgres enum column (`user_role`, `institution_type`, `clearance_level`, `case_status`, …) fails with *"column is of type user_role but expression is of type character varying"*. |

Use Supabase's **session** pooler (port 5432), not the transaction pooler (6543) —
the latter does not support the prepared statements Hibernate relies on.

## Running

```bash
./mvnw spring-boot:run          # http://localhost:8080
./mvnw test                     # unit + slice tests
./mvnw -DskipTests package      # target/ims-backend-3.0.0.jar
```

API documentation is generated from the running controllers:

- Swagger UI — <http://localhost:8080/swagger-ui.html>
- OpenAPI 3 JSON — <http://localhost:8080/v3/api-docs>

## Architecture

```
web/ + mobile/  ──►  Controller  ──►  Service  ──►  Repository  ──►  PostgreSQL
                         │              │
                       DTO           Domain entity
```

| Layer | Package | Responsibility |
|---|---|---|
| Controller | `rw.gov.ims.web` | HTTP only: bind, validate, delegate. No business rules. |
| DTO | `rw.gov.ims.dto` | Request/response shapes. Snake-case JSON to match the existing clients. |
| Service | `rw.gov.ims.service` | Business rules, authorization decisions, transactions, auditing. |
| Repository | `rw.gov.ims.repository` | Spring Data JPA. Native SQL only where Postgres-specific (arrays, trigram search). |
| Domain | `rw.gov.ims.domain` | JPA entities mapped to the live schema. |
| Security | `rw.gov.ims.security` | JWT, RBAC matrix, runtime access enforcement. |

The schema is owned by the SQL files in `../database/` and is already live.
`spring.jpa.hibernate.ddl-auto` is `none` and must stay that way — Hibernate must
never alter this schema.

## Security model

Authorization is enforced in two independent layers:

1. **Permission** — the caller's role must hold the permission a route requires.
   The matrix lives in `security/Rbac.java` and mirrors `web/src/lib/rbac.ts`
   exactly; the two must be changed together or a menu item 403s.
2. **Clearance** — the caller's clearance must equal or exceed the classification of
   each record returned. Unknown or missing clearance falls back to `UNCLASSIFIED`:
   a token that does not say what it is cleared for gets the least access, never the
   most.

Beyond that, `JwtAuthenticationFilter` consults `AccessEnforcementService` on every
authenticated request. This is what makes session revocation, Emergency Lockdown and
the System Controls switches take effect on live tokens rather than only at the next
sign-in.

**On CSRF:** Spring's CSRF filter is disabled deliberately. CSRF attacks ambient
credentials — cookies the browser attaches on its own. This API authenticates only
from an explicit `Authorization: Bearer` header, which an attacker's page cannot
cause the browser to send, and holds no server-side session. A CSRF token here would
protect nothing while breaking both mobile clients. The protections that do apply —
a closed CORS allow-list and strict response headers (CSP, HSTS, `X-Frame-Options:
DENY`, `nosniff`) — are configured in `SecurityConfig`.

## Notes carried over from the previous implementation

Behaviours that look like bugs but are load-bearing, and one-way corrections made
during the port:

- **`limit` is an alias for `page_size`.** The whole client library sends `limit`.
  A helper that ignored it silently truncated every list to 20 rows.
- **The token's `institution` is derived from the role**, not read from
  `users.institution`. The two disagree for one seeded `SYSTEM_ADMIN` account. Login
  derived it while refresh read the column, so a token's meaning changed on rotation;
  the port derives it in both paths.
- **IDS alerts now actually insert.** The previous alert insert wrote `type`,
  `description` and `source_institution` — none of which exist on `alerts` — and
  omitted the NOT NULL `source_tag` and `message`, so no intrusion alert was ever
  created despite the detection logic running on every login.
- **Blocked-by-lockdown attempts are now recorded.** `failure_reason` has a CHECK
  constraint that does not accept `ADMIN_LOCKDOWN`, so those inserts were rejected
  outright and the attempt vanished.
- **Refresh preserves session device and location.** The previous rotation inserted
  only the four required columns, blanking that operator in the Live Activity console
  on every refresh.
- **`login`/`verify-otp` are deliberately not `@Transactional`** — a throw inside a
  transaction would roll back the `login_attempts` row and `AUTH_FAILED` audit entry
  recording the very rejection that caused it.
- **Audit and incident writes live in their own beans** (`AuditWriter`,
  `SecurityIncidentRecorder`) so `REQUIRES_NEW` actually applies. A transactional call
  between two methods of the same bean goes through neither the proxy nor the
  annotation.
