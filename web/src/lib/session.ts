import Cookies from 'js-cookie'

/**
 * The one place the session cookie pair is written, read and cleared.
 *
 * It exists because the attributes drifted: sign-in wrote them one way and the
 * token-refresh path in `lib/api.ts` wrote them another, and the two only
 * disagreed on deployments where the difference was fatal. Anything that touches
 * these cookies goes through here so they cannot diverge again.
 */

export const ACCESS_COOKIE = 'ims_access_token'
export const REFRESH_COOKIE = 'ims_refresh_token'

/** Matches the 8h access token's own lifetime with room to spare. */
const ACCESS_DAYS = 1
/** Matches the refresh token's 7d expiry issued by /auth/login. */
const REFRESH_DAYS = 7

/**
 * `secure` has to be decided per origin rather than hard-coded.
 *
 * The dev server and the on-premise pilots serve plain HTTP, and a browser
 * discards a `Secure` cookie set from an HTTP origin without reporting an error.
 * Writing one during a token refresh is how a signed-in operator got thrown back
 * to /login mid-session: the rotated pair was never stored, the next request
 * therefore carried no token, and the refresh that followed presented a token
 * the server had already revoked.
 *
 * `sameSite: 'lax'` rather than 'strict' so that arriving from an external link
 * — an emailed alert, for instance — still lands on an authenticated session.
 */
function cookieAttrs(expires: number): Cookies.CookieAttributes {
  const isHttps = typeof window !== 'undefined' && window.location.protocol === 'https:'
  return { secure: isHttps, sameSite: 'lax', expires }
}

export function setSessionCookies(accessToken: string, refreshToken: string): void {
  Cookies.set(ACCESS_COOKIE, accessToken, cookieAttrs(ACCESS_DAYS))
  Cookies.set(REFRESH_COOKIE, refreshToken, cookieAttrs(REFRESH_DAYS))
}

export function clearSessionCookies(): void {
  Cookies.remove(ACCESS_COOKIE)
  Cookies.remove(REFRESH_COOKIE)
}

export function getAccessToken(): string | undefined {
  return Cookies.get(ACCESS_COOKIE)
}

export function getRefreshToken(): string | undefined {
  return Cookies.get(REFRESH_COOKIE)
}
