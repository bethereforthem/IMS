/**
 * Credential constants shared with the backend.
 *
 * This file exists to hold values that are *not* product copy, so that
 * `scripts/extract-i18n.js` can be told to skip it without also blinding the
 * extractor to real user-facing text sitting in the same module. Nothing here
 * is ever rendered as a sentence; if you find yourself adding a message, it
 * belongs in `lib/i18n/en.ts` instead.
 */

/**
 * The password every new account is opened with unless the administrator
 * chooses one. Mirrors `AdminService.DEFAULT_INITIAL_PASSWORD` in the backend.
 *
 * Held on the client rather than returned by the API, deliberately. No endpoint
 * echoes a password back — `verify-admin-console.js` asserts that a create
 * response does not so much as contain the word — because a password in a
 * response body is also a password in a proxy log, a browser cache, and the HAR
 * file somebody attaches to a bug report. This particular value is not a secret:
 * it is printed in every welcome letter and shown on the create form, so a
 * second copy of it costs nothing.
 *
 * If the backend constant changes, change this one too. The two are checked
 * against each other by `scripts/verify-credentials-mail.js`.
 */
export const TEMPORARY_PASSWORD = 'Password@123'
