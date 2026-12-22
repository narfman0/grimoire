// Who is making this request: a browser session (cookie) or a script
// (personal API token). Called once per request from hooks.server.ts.

import { json, type RequestEvent } from '@sveltejs/kit';
import { bearerToken, loadUserFromToken, scopesAllow, scopesFor } from '$lib/server/auth/api-tokens';
import { isRateLimited, rateLimitMax } from '$lib/server/auth/rate-limit';
import { loadUserFromCookie } from '$lib/server/auth/sessions';

function refuse(status: number, message: string, requestId: string): Response {
  return json(
    { message, requestId },
    { status, headers: status === 401 ? { 'WWW-Authenticate': 'Bearer' } : {} }
  );
}

/** Fill `locals.user`. Returns a response only when the request must stop
 *  here: a bad token, or a token used outside its scopes.
 *
 *  A request that carries a token is judged by the token alone. Its cookie
 *  is ignored, so a token can never borrow a session's reach, and a wrong
 *  token is an error rather than a quiet fall back to the session. */
export async function authenticate(event: RequestEvent): Promise<Response | null> {
  const token = bearerToken(event.request.headers.get('authorization'));
  if (token === null) {
    event.locals.user = await loadUserFromCookie(event.cookies);
    return null;
  }

  event.locals.user = null;
  const requestId = event.locals.requestId;
  const ip = event.getClientAddress();
  const auth = await loadUserFromToken(token);
  if (!auth) {
    // Tokens cannot be guessed, but there is no reason to let anyone try.
    if (isRateLimited(`bad-token:${ip}`, rateLimitMax('bad-token', 20), 15 * 60 * 1000)) {
      return refuse(429, 'too many attempts; try again later', requestId);
    }
    return refuse(401, 'invalid or expired API token', requestId);
  }
  // An admin-only scope is checked again here, not just when the token is
  // made: a demoted admin's token keeps its scopes in the row but loses them.
  const permitted = scopesFor(auth.user.isAdmin);
  const scopes = auth.scopes.filter((s) => permitted.includes(s));
  if (!scopesAllow(scopes, event.request.method, event.route.id)) {
    return refuse(403, 'this API token does not have access to this route', requestId);
  }
  event.locals.user = auth.user;
  event.locals.apiToken = { id: auth.tokenId, scopes };
  return null;
}
