/**
 * "The service did not answer" versus "the session is not good".
 *
 * Both used to look the same to the app (any error from the token check meant signed out), so a database outage sent every signed-in
 * person to the sign-in page. They are different, and the app must treat them differently while staying CLOSED in both:
 *   - signed out (no session, bad or expired token, refused refresh): the sign-in page, as always.
 *   - unavailable (network failure, timeout, a 5xx from the auth service): "ULM can't be reached right now" and Try again.
 *     Nothing private is shown, no session cookie is touched, and nobody is told they are signed out.
 * Only an explicit outage signal counts as unavailable. Anything unclear is "signed out", the safe default.
 */

/** The digest the error screens look for. Next keeps a digest that is already set on a thrown error, so it reaches the browser even in production, where messages are hidden. */
export const UNAVAILABLE_DIGEST = "ULM_UNAVAILABLE";
export const UNAVAILABLE_TITLE = "ULM can't be reached right now";
export const UNAVAILABLE_BODY = "Nothing is wrong with your account or your data. Wait a moment, then try again.";

export class ServiceUnavailableError extends Error {
  readonly digest = UNAVAILABLE_DIGEST;
  constructor() {
    super("The service is unavailable");
    this.name = "ServiceUnavailableError";
  }
}

/** Does this error say the service could not be reached (rather than that the session is bad)? */
export function isServiceUnavailable(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const e = error as { name?: unknown; status?: unknown; message?: unknown };
  const name = typeof e.name === "string" ? e.name : "";
  if (name === "AuthRetryableFetchError" || name === "AuthUnknownError") return true;
  if (name === "TimeoutError" || name === "AbortError" || name === "ServiceUnavailableError") return true;
  if (typeof e.status === "number" && (e.status === 0 || e.status >= 500)) return true;
  if (error instanceof TypeError && /fetch|network|socket|ECONN|ENOTFOUND|EAI_AGAIN/i.test(String(e.message ?? ""))) return true;
  return false;
}

export type ClaimsOutcome = { kind: "user"; claims: { sub: string; email?: unknown } & Record<string, unknown> } | { kind: "signed_out" } | { kind: "unavailable" };

/**
 * Verify the caller's token and say which of the three it is. An error always wins over data: nothing that came back
 * with an error is ever treated as a person. A thrown network failure is "unavailable"; any other throw is a bug and is rethrown.
 */
export async function verifyClaims(auth: { getClaims: () => Promise<{ data: { claims: object } | null; error: unknown }> }): Promise<ClaimsOutcome> {
  let result: { data: { claims: object } | null; error: unknown };
  try {
    result = await auth.getClaims();
  } catch (e) {
    if (isServiceUnavailable(e)) return { kind: "unavailable" };
    throw e;
  }
  if (result.error) return isServiceUnavailable(result.error) ? { kind: "unavailable" } : { kind: "signed_out" };
  const claims = result.data?.claims as Record<string, unknown> | undefined;
  if (!claims || typeof claims.sub !== "string" || claims.sub.length === 0) return { kind: "signed_out" };
  return { kind: "user", claims: claims as { sub: string } & Record<string, unknown> };
}
