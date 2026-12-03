import "server-only";
import { randomBytes, createHash, createHmac } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { timingSafeEqualStrings, isMcpScope, OAUTH_SCOPES, generateRawToken, hashToken, last4, type McpScope } from "./tokens";
import { cutWhole, storable } from "@/lib/self-mastery/storable-text";

/**
 * the hand-rolled OAuth 2.1
 * authorization server that satisfies Claude's (and, per verification,
 * ChatGPT's and Gemini's) custom-connector UI — none of the three accept a
 * pasted bearer token. This module holds every piece of protocol logic
 * that is security-critical: PKCE, single-use codes, client validation,
 * refresh-token rotation with reuse detection. Route handlers under
 * app/api/mcp/oauth/* are thin — they parse the HTTP request, call in here,
 * and shape the response. Keeping the logic here, not spread across three
 * route files, is what makes it auditable as one thing.
 *
 * UNTYPED `SupabaseClient` throughout, same reason as lib/mcp/tokens.ts: the
 * tables this file reads/writes (mcp_oauth_clients, mcp_oauth_codes,
 * mcp_oauth_refresh_tokens) are a NEW migration, not yet applied/regenerated
 * into database.types.ts at the time this is written — see
 * apply-migration.sh's own rule against hand-typing tables that don't exist
 * in the real database yet. A `Database`-typed client (e.g. from
 * createServiceRoleClient()) is still assignable here; this file just never
 * asserts more than the real, applied schema can back up.
 *
 * WHO CALLS THIS WITH WHICH CLIENT — the same session/no-session asymmetry
 * lib/mcp/tokens.ts already established, extended to three more tables:
 * - registerOAuthClient / getOAuthClient: SERVICE-ROLE always. Client
 *   registration (DCR) happens before any user is involved at all — there is
 *   no session to scope through — and looking a client up at /authorize or
 *   /token is the same: mcp_oauth_clients carries no RLS policies at all
 *   (deny-all by construction, same shape DATA-INVENTORY.md found already
 *   correct for this program's two truly-operational tables).
 * - mintAuthorizationCode: the CALLER'S OWN per-request client (from
 *   requireUser()), because /authorize is the one step in this whole flow
 *   where a real, cookie-authenticated ULM session exists. The code row
 *   is genuinely user-owned data and mcp_oauth_codes' RLS policies reflect
 *   that (own-row select/insert, same shape as mcp_access_tokens).
 * - consumeAuthorizationCode, mintRefreshToken, runRefreshGrant:
 *   SERVICE-ROLE always. /token is a server-to-server POST with a bearer
 *   credential in the body, never a cookie — there is no session to scope
 *   through, the same reason verifyAccessToken (lib/mcp/tokens.ts) needs
 *   service-role for its anonymous-token lookup.
 */

const CODE_PREFIX = "ulm_oauthcode_";
const REFRESH_PREFIX = "ulm_oauthrefresh_";
const CLIENT_ID_PREFIX = "ulm_client_";

/** Generous enough to survive a real redirect round-trip; short enough that a leaked code is worthless within minutes. */
export const AUTH_CODE_TTL_SECONDS = 120;

/**
 * dynamic client registrations allowed per client IP per trailing hour.
 *
 * REPLACES the old global ceiling (MAX_REGISTERED_CLIENTS = 50, counted over
 * the whole table): /register is unauthenticated, so anyone could fill that
 * table and lock EVERY account out of connecting a new OAuth client
 * (production was already at 24/50 from one account's testing). The table is
 * now bounded by public.mcp_oauth_prune_stale_clients() (its database file) and
 * per-IP registration by this limit.
 *
 * 20, not 10: the e2e consent spec and the Lead-run verification scripts
 * register several clients per run from one IP. Override with
 * MCP_OAUTH_REGISTRATIONS_PER_IP_PER_HOUR if that proves wrong.
 */
export const MAX_REGISTRATIONS_PER_IP_PER_HOUR = (() => {
  const n = Number(process.env.MCP_OAUTH_REGISTRATIONS_PER_IP_PER_HOUR);
  return Number.isInteger(n) && n > 0 ? n : 20;
})();

/** The client IP a registration came from: first `x-forwarded-for` hop (Vercel sets it), else `x-real-ip`, else null. */
export function clientIpFromHeaders(headers: Headers): string | null {
  const forwarded = headers.get("x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim();
  if (first) return first;
  const real = headers.get("x-real-ip")?.trim();
  return real || null;
}

/**
 * HMAC-SHA256(app secret, ip) as hex -- what mcp_oauth_clients.registration_ip_hash stores. KEYED on purpose: a plain hash of an IPv4
 * address is reversible by enumerating 2^32 addresses; without the secret it isn't. Keyed with API_KEY_ENCRYPTION_SECRET (a setting
 * the app already requires, and one the connector will not turn on without) behind a fixed label, so this use can never collide with
 * another use of that secret. Rotating it only resets the hourly windows. No IP or no secret -> null (no limit can be applied, and
 * the caller treats a null as "unknown address", never as a match for anyone else).
 */
export function hashRegistrationIp(ip: string | null): string | null {
  if (!ip) return null;
  const secret = process.env.API_KEY_ENCRYPTION_SECRET?.trim();
  if (!secret) return null;
  return createHmac("sha256", `ulm-mcp-registration-ip:${secret}`).update(ip, "utf8").digest("hex");
}

/**
 * The hash both address limits (registration per hour, failed tries per minute) are counted under. A request with no address at all
 * (no x-forwarded-for and no x-real-ip) is counted under ONE shared "unknown address" bucket, so a missing address is never a way
 * around a limit. Only a missing app secret gives null (the connector is off then).
 */
export const UNKNOWN_ADDRESS = "unknown";
export function requestIpHash(headers: Headers): string | null {
  return hashRegistrationIp(clientIpFromHeaders(headers) ?? UNKNOWN_ADDRESS);
}

function randomToken(prefix: string): string {
  return prefix + randomBytes(32).toString("base64url");
}

function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/**
 * Every function below returns a generic, caller-safe message on a DB
 * failure (never a raw Postgres/PostgREST error to whoever's on the other
 * end of an HTTP response — some of these endpoints are unauthenticated by
 * design, see registerOAuthClient). That genericness cost real investigation
 * time once already: `mintAuthorizationCode`'s swallowed error was a
 * `23502 null value in column "expires_at" violates not-null constraint` —
 * the exact column and cause, sitting in a Supabase response this code
 * never looked at. This logs the REAL error (code + message only — never
 * the row payload, which can carry a raw token/code) server-side, so the
 * next version of this mistake shows up in Vercel's function logs instead
 * of costing another investigation from scratch.
 */
function logDbError(context: string, error: { code?: string; message?: string } | null | undefined): void {
  if (!error) return;
  console.error(`[mcp/oauth] ${context} failed: code=${error.code ?? "?"} message=${error.message ?? "?"}`);
}

/**
 * RFC 7636 S256: base64url(sha256(code_verifier)) compared to the
 * code_challenge recorded at /authorize time. Constant-time compare
 * (`timingSafeEqualStrings`, imported from lib/mcp/tokens.ts — not
 * reimplemented) because a code_challenge is effectively a stored secret
 *-adjacent value for the lifetime of the code.
 */
export function verifyPkce(codeVerifier: string, codeChallenge: string): boolean {
  if (!codeVerifier || !codeChallenge) return false;
  const computed = createHash("sha256").update(codeVerifier, "utf8").digest("base64url");
  return timingSafeEqualStrings(computed, codeChallenge);
}

/**
 * RFC 8252 sec 7.3's loopback exception aside, every redirect_uri this
 * server will ever accept is `https://`. Claude/ChatGPT/Gemini's own
 * documented callback hosts are all https; the
 * loopback allowance exists only so a local manual test (`curl`/a script
 * against this route during development) isn't forced to stand up TLS.
 */
/** Longest redirect address accepted at registration. */
export const MAX_REDIRECT_URI_LENGTH = 2048;

export function isValidRedirectUri(uri: string): boolean {
  if (uri.length > MAX_REDIRECT_URI_LENGTH) return false;
  // The text itself must say "https://" or "http://" and then a host: a browser reads "https:///cb" or a backslash as something else
  // than the text says, so the parsed address alone is not enough.
  if (!/^https?:\/\/[^/\\?#\s]/i.test(uri) || /[\u0000-\u001f\u007f\\]/.test(uri)) return false;
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return false;
  }
  // an address with a login in it or a fragment is never a callback address (RFC 6749 3.1.2: no fragment)
  if (parsed.username || parsed.password || parsed.hash || uri.includes("#")) return false;
  if (parsed.protocol === "https:") return true;
  if (parsed.protocol === "http:") {
    return parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "[::1]" || parsed.hostname === "::1";
  }
  return false;
}

/**
 * Parses an OAuth `scope` request param (space-separated, RFC 6749 sec 3.3)
 * into our own McpScope vocabulary. Returns `null` for a request naming a
 * scope this server doesn't have — never silently drops the unknown one and
 * grants a narrower set than what was asked for, which would look like
 * success while quietly under-provisioning. Returns an empty array (not
 * `null`) for an empty/omitted param — deciding what "no scope requested"
 * defaults to is the caller's policy choice, not this function's.
 */
export function parseScopeParam(scopeParam: string | null | undefined): McpScope[] | null {
  if (!scopeParam || scopeParam.trim().length === 0) return [];
  const parts = scopeParam.trim().split(/\s+/);
  const scopes: McpScope[] = [];
  for (const part of parts) {
    if (!isMcpScope(part) || !OAUTH_SCOPES.includes(part)) return null;
    if (!scopes.includes(part)) scopes.push(part);
  }
  return scopes;
}

export interface OAuthClientRegistrationInput {
  redirect_uris?: unknown;
  client_name?: unknown;
  token_endpoint_auth_method?: unknown;
  grant_types?: unknown;
  response_types?: unknown;
}

export interface OAuthClientMetadata {
  client_id: string;
  client_id_issued_at: number;
  client_name: string | null;
  redirect_uris: string[];
  token_endpoint_auth_method: "none";
  grant_types: ["authorization_code", "refresh_token"];
  response_types: ["code"];
}

/**
 * Validates a raw RFC 7591 registration request. Deliberately narrow: this
 * server supports exactly one client shape — a public client (no secret)
 * doing authorization_code + PKCE. A request naming `client_secret_post` or
 * similar for `token_endpoint_auth_method` is not an error — RFC 7591
 * permits (and MCP clients in practice tolerate) a server normalizing fields
 * it doesn't support, so this silently overrides to `"none"` rather than
 * rejecting a real client's registration attempt over a field neither Claude
 * nor ChatGPT nor Gemini choose for us.
 */
export function validateClientRegistration(
  input: OAuthClientRegistrationInput
): { ok: true; redirectUris: string[]; clientName: string | null } | { ok: false; message: string } {
  const redirectUris = input.redirect_uris;
  if (!Array.isArray(redirectUris) || redirectUris.length === 0) {
    return { ok: false, message: "redirect_uris must be a non-empty array." };
  }
  if (redirectUris.length > 10) {
    return { ok: false, message: "Too many redirect_uris (max 10)." };
  }
  const normalized: string[] = [];
  for (const uri of redirectUris) {
    if (typeof uri !== "string" || !isValidRedirectUri(uri)) {
      return { ok: false, message: `Invalid redirect_uri: ${String(uri)}` };
    }
    normalized.push(uri);
  }
  const clientNameRaw = input.client_name;
  const clientName =
    typeof clientNameRaw === "string" && storable(clientNameRaw).trim().length > 0
      ? cutWhole(storable(clientNameRaw).trim(), 200)
      : null;
  return { ok: true, redirectUris: normalized, clientName };
}

interface OAuthClientRow {
  client_id: string;
  client_name: string | null;
  redirect_uris: string[];
  created_at: string;
}

/**
 * RFC 7591 Dynamic Client Registration. SERVICE-ROLE — see the file header.
 * Unauthenticated by design: this is the one endpoint in the whole MCP
 * surface any stranger on the internet can call, which is why validation
 * here is deliberately strict (exact redirect_uri scheme rules, a per-IP
 * hourly registration limit -- that change) even though registering a client, on its own, grants
 * no access to anything — see app/api/mcp/oauth/authorize/route.ts's
 * mandatory consent step for why that is true, and why it must stay true.
 */
export async function registerOAuthClient(
  supabase: SupabaseClient,
  input: OAuthClientRegistrationInput,
  options: { ipHash?: string | null; now?: Date } = {}
): Promise<{ ok: true; client: OAuthClientMetadata } | { ok: false; status: number; error: string; message: string }> {
  const validated = validateClientRegistration(input);
  if (!validated.ok) {
    return { ok: false, status: 400, error: "invalid_client_metadata", message: validated.message };
  }

  const ipHash = options.ipHash ?? null;
  if (ipHash) {
    const since = new Date((options.now ?? new Date()).getTime() - 60 * 60 * 1000).toISOString();
    const { data: recent, error: countError } = await supabase
      .from("mcp_oauth_clients")
      .select("id")
      .eq("registration_ip_hash", ipHash)
      .gte("created_at", since);
    logDbError("registerOAuthClient per-IP count on mcp_oauth_clients", countError);
    if (countError) {
      // Fail closed on an unreadable limit, same posture as the tool-call rate limiter.
      return { ok: false, status: 503, error: "temporarily_unavailable", message: "Registration is temporarily unavailable. Try again shortly." };
    }
    if ((recent ?? []).length >= MAX_REGISTRATIONS_PER_IP_PER_HOUR) {
      return {
        ok: false,
        status: 429,
        error: "temporarily_unavailable",
        message: "Too many client registrations from this network in the last hour. Try again later.",
      };
    }
  }

  const clientId = randomToken(CLIENT_ID_PREFIX);
  const { data, error } = await supabase
    .from("mcp_oauth_clients")
    .insert({ client_id: clientId, client_name: validated.clientName, redirect_uris: validated.redirectUris, registration_ip_hash: ipHash })
    .select("client_id, client_name, redirect_uris, created_at")
    .single();
  if (error || !data) {
    logDbError("registerOAuthClient insert into mcp_oauth_clients", error);
    return { ok: false, status: 500, error: "server_error", message: "Couldn't register the client. Try again." };
  }

  const row = data as OAuthClientRow;
  return {
    ok: true,
    client: {
      client_id: row.client_id,
      client_id_issued_at: Math.floor(new Date(row.created_at).getTime() / 1000),
      client_name: row.client_name,
      redirect_uris: row.redirect_uris,
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    },
  };
}

/**
 * The label an OAuth-issued mcp_access_tokens row gets in Settings'
 * connector list. MUST use the human-meaningful `client_name` a DCR
 * registration provided ("Claude", "ChatGPT"), never the raw `client_id`
 * (a ~50-char random string, e.g. `ulm_client_Oqnz20Fqx4YJ2WbhzSFCROot`)
 * — found live: the client_id-based label was both what triggered a real
 * 320px overflow in Settings (a long, unbroken value with no wrap points
 * beats a flex box with no `min-w-0`, see components/settings/
 * connector-settings.tsx) and, independent of that display bug, useless to
 * Ayman for the thing this list exists for — recognizing which connector to
 * revoke. A registration that supplied no client_name falls back to a
 * plain, honest "unnamed connector", NOT the client_id either.
 */
export function formatOAuthTokenLabel(client: { client_name: string | null } | null): string {
  return `OAuth: ${client?.client_name?.trim() || "unnamed connector"}`;
}

/** SERVICE-ROLE — see the file header. Returns null for an unknown client_id, never throws. */
export async function getOAuthClient(supabase: SupabaseClient, clientId: string): Promise<OAuthClientRow | null> {
  const { data, error } = await supabase
    .from("mcp_oauth_clients")
    .select("client_id, client_name, redirect_uris, created_at")
    .eq("client_id", clientId)
    .maybeSingle();
  if (error || !data) {
    logDbError("getOAuthClient select from mcp_oauth_clients", error);
    return null;
  }
  return data as OAuthClientRow;
}

export interface MintCodeParams {
  clientId: string;
  userId: string;
  redirectUri: string;
  codeChallenge: string;
  codeChallengeMethod: string;
  resource?: string | null;
  scopes: McpScope[];
}

/**
 * Mints a single-use authorization code. Called from the CALLER'S OWN
 * per-request client (requireUser()) — see the file header. Validates
 * `codeChallengeMethod` here, not just at consumption: OAuth 2.1 requires
 * PKCE, and "plain" is a real, still-sometimes-implemented downgrade this
 * server refuses outright rather than accepting and hoping nobody asks for
 * it — accepting "plain" here would mean a code_challenge that's just the
 * verifier itself, sent in the clear over the (browser-visible) redirect
 * chain, defeating the entire point of PKCE.
 */
export async function mintAuthorizationCode(
  supabase: SupabaseClient,
  params: MintCodeParams
): Promise<{ ok: true; code: string } | { ok: false; message: string }> {
  if (params.codeChallengeMethod !== "S256") {
    return { ok: false, message: `Unsupported code_challenge_method: "${params.codeChallengeMethod}". Only S256 is accepted.` };
  }
  if (!params.codeChallenge) {
    return { ok: false, message: "code_challenge is required." };
  }
  if (params.scopes.length === 0) {
    return { ok: false, message: "At least one scope is required." };
  }

  const rawCode = randomToken(CODE_PREFIX);
  const expiresAt = new Date(Date.now() + AUTH_CODE_TTL_SECONDS * 1000).toISOString();

  const { error } = await supabase.from("mcp_oauth_codes").insert({
    code_hash: sha256Hex(rawCode),
    client_id: params.clientId,
    user_id: params.userId,
    redirect_uri: params.redirectUri,
    code_challenge: params.codeChallenge,
    code_challenge_method: params.codeChallengeMethod,
    resource: params.resource ?? null,
    scopes: params.scopes,
    // THE BUG (found by the Lead running the live insert as the real user and
    // reading the actual Postgres error, 23502 on this exact column):
    // expiresAt was computed above and never passed here. mcp_oauth_codes
    // declares `expires_at timestamptz not null` with no default (migration
    // 132), so every single call failed this insert, and it read as
    // 500/server_error from the outside. 168 mocked tests could not see it —
    // see lib/mcp/__tests__/oauth-schema-coverage.test.ts, the regression
    // test added alongside this fix, which reads the real migration text
    // rather than mocking the constraint away.
    expires_at: expiresAt,
  });
  if (error) {
    logDbError("mintAuthorizationCode insert into mcp_oauth_codes", error);
    return { ok: false, message: "Couldn't issue an authorization code. Try again." };
  }

  return { ok: true, code: rawCode };
}

interface OAuthCodeRow {
  id: string;
  client_id: string;
  user_id: string;
  redirect_uri: string;
  code_challenge: string;
  code_challenge_method: string;
  resource: string | null;
  scopes: string[];
  expires_at: string;
  used_at: string | null;
}

export interface ConsumeCodeParams {
  rawCode: string;
  clientId: string;
  redirectUri: string;
  codeVerifier: string;
}

export type ConsumeCodeResult =
  | { ok: true; codeId: string; userId: string; scopes: McpScope[]; resource: string | null }
  | { ok: false; error: "invalid_grant" | "invalid_request"; message: string };

/**
 * Redeems an authorization code. SERVICE-ROLE — see the file header.
 *
 * SINGLE-USE IS ENFORCED BY THE UPDATE ITSELF, NOT BY A CHECK-THEN-WRITE.
 * `UPDATE ... WHERE used_at IS NULL` is the entire mechanism: two concurrent
 * redemption attempts for the same code race at the database, and at most
 * one `UPDATE` can match a still-NULL `used_at` — the loser gets zero rows
 * back and is treated as "already used," exactly as it should be. A
 * SELECT-to-check-unused followed by a separate UPDATE would have a real
 * window between the two statements where both requests could see
 * "unused" and both proceed — RFC 6749 sec 10.5 requires a code to be
 * single-use for exactly this reason (a leaked/duplicated code must not
 * silently mint two valid sessions).
 */
export async function consumeAuthorizationCode(
  supabase: SupabaseClient,
  params: ConsumeCodeParams
): Promise<ConsumeCodeResult> {
  const hash = sha256Hex(params.rawCode);
  const { data, error } = await supabase
    .from("mcp_oauth_codes")
    .update({ used_at: new Date().toISOString() })
    .eq("code_hash", hash)
    .is("used_at", null)
    .select("id, client_id, user_id, redirect_uri, code_challenge, code_challenge_method, resource, scopes, expires_at, used_at")
    .maybeSingle();

  if (error || !data) {
    // A genuine DB error (not "zero rows matched", which maybeSingle
    // returns as data:null, error:null) is worth knowing about; a routine
    // "no such code" is not, so this only fires on the former.
    logDbError("consumeAuthorizationCode update on mcp_oauth_codes", error);
    return { ok: false, error: "invalid_grant", message: "Authorization code is invalid, already used, or expired." };
  }

  const row = data as OAuthCodeRow;

  // Every check below runs AFTER the code is already marked used — a code
  // that fails one of these checks is spent either way (an attacker probing
  // client_id/redirect_uri/verifier combinations against a real code gets
  // exactly one guess, not unlimited attempts against a code that stays
  // "live" until they guess right).
  if (new Date(row.expires_at).getTime() < Date.now()) {
    return { ok: false, error: "invalid_grant", message: "Authorization code has expired." };
  }
  if (!timingSafeEqualStrings(row.client_id, params.clientId)) {
    return { ok: false, error: "invalid_grant", message: "client_id does not match the code's issuer." };
  }
  if (row.redirect_uri !== params.redirectUri) {
    return { ok: false, error: "invalid_grant", message: "redirect_uri does not match the one used at authorization." };
  }
  if (!verifyPkce(params.codeVerifier, row.code_challenge)) {
    return { ok: false, error: "invalid_grant", message: "PKCE verification failed." };
  }

  return {
    ok: true,
    codeId: row.id,
    userId: row.user_id,
    scopes: row.scopes.filter(isMcpScope),
    resource: row.resource,
  };
}

/** Is the exchanged code's row still there? Ending connections deletes it, so a gone (or unreadable) row means: hand nothing out. */
export async function signInCodeStillThere(supabase: SupabaseClient, codeId: string): Promise<boolean> {
  const { data, error } = await supabase.from("mcp_oauth_codes").select("id").eq("id", codeId).maybeSingle();
  logDbError("signInCodeStillThere select on mcp_oauth_codes", error);
  return !error && !!data;
}

/** Takes back a pair that was minted for an exchange that was ended meanwhile (it is never sent to the app). */
export async function withdrawExchange(supabase: SupabaseClient, userId: string, accessTokenId: string): Promise<void> {
  const revoked = await supabase.from("mcp_access_tokens").update({ revoked_at: new Date().toISOString() }).eq("id", accessTokenId).eq("user_id", userId);
  const removed = await supabase.from("mcp_oauth_refresh_tokens").delete().eq("access_token_id", accessTokenId).eq("user_id", userId);
  logDbError("withdrawExchange", revoked.error ?? removed.error);
}

/**
 * Mints the FIRST refresh token alongside the access token issued by the
 * authorization_code grant. SERVICE-ROLE — see the file header. Every later
 * refresh token is minted inside public.mcp_oauth_refresh_grant (migration
 * 217, via runRefreshGrant below), together with its rotation and
 * reuse-detection, in one serialized transaction.
 */
export async function mintRefreshToken(
  supabase: SupabaseClient,
  params: { accessTokenId: string; clientId: string; userId: string }
): Promise<{ ok: true; refreshToken: string } | { ok: false; message: string }> {
  const rawRefreshToken = randomToken(REFRESH_PREFIX);
  const { error } = await supabase.from("mcp_oauth_refresh_tokens").insert({
    token_hash: sha256Hex(rawRefreshToken),
    access_token_id: params.accessTokenId,
    client_id: params.clientId,
    user_id: params.userId,
  });
  if (error) {
    logDbError("mintRefreshToken insert into mcp_oauth_refresh_tokens", error);
    return { ok: false, message: "Couldn't issue a refresh token. Try again." };
  }
  return { ok: true, refreshToken: rawRefreshToken };
}

export type RefreshGrantResult =
  | { outcome: "ok"; accessToken: string; refreshToken: string; accessTokenId: string; scopes: McpScope[] }
  | { outcome: "invalid" }
  | { outcome: "reuse" }
  | { outcome: "revoked" }
  | { outcome: "cap" }
  | { outcome: "error" };

/**
 * the ENTIRE refresh_token grant, via public.mcp_oauth_refresh_grant
 * (its database file) -- one transaction serialized per (user, client). Replaces
 * the multi-call sequence (rotate -> read scopes -> mint -> re-point schedules
 * -> revoke -> mint refresh, and a separate reuse-detection sequence) whose
 * steps a concurrent replay could interleave with, leaving a live token alive
 * after reuse detection. See the migration header for the race and the
 * outcomes.
 *
 * Raw secrets are generated HERE and only their hashes (plus the access
 * token's last4) go to SQL -- the same shape createAccessToken /
 * mintRefreshToken store. The raw values are returned only on `ok`.
 *
 * `cap` is the migration-215 live-token-cap trigger (shouldn't happen on a
 * refresh, since the function revokes the old token before inserting the new
 * one; kept so a real cap error is reported clearly, not as a 500 blob).
 * Service-role client required (EXECUTE is granted to service_role only).
 */
export async function runRefreshGrant(
  supabase: SupabaseClient,
  rawRefreshToken: string,
  params: { label: string; expiresAt: string }
): Promise<RefreshGrantResult> {
  const newAccessToken = generateRawToken();
  const newRefreshToken = randomToken(REFRESH_PREFIX);
  const { data, error } = await supabase.rpc("mcp_oauth_refresh_grant", {
    p_refresh_token_hash: sha256Hex(rawRefreshToken),
    p_new_access_token_hash: hashToken(newAccessToken),
    p_new_access_token_last4: last4(newAccessToken),
    p_new_refresh_token_hash: sha256Hex(newRefreshToken),
    p_label: params.label,
    p_expires_at: params.expiresAt,
  });
  if (error) {
    if (typeof error.message === "string" && error.message.includes("mcp_token_cap:")) return { outcome: "cap" };
    logDbError("runRefreshGrant rpc mcp_oauth_refresh_grant", error);
    return { outcome: "error" };
  }
  const result = (data ?? {}) as { outcome?: string; access_token_id?: string; scopes?: string[] };
  switch (result.outcome) {
    case "ok":
      if (!result.access_token_id || !Array.isArray(result.scopes)) return { outcome: "error" };
      return {
        outcome: "ok",
        accessToken: newAccessToken,
        refreshToken: newRefreshToken,
        accessTokenId: result.access_token_id,
        scopes: result.scopes.filter(isMcpScope),
      };
    case "invalid":
    case "reuse":
    case "revoked":
      return { outcome: result.outcome };
    default:
      logDbError("runRefreshGrant unexpected outcome", { message: JSON.stringify(result) });
      return { outcome: "error" };
  }
}

/**
 * Read-only lookup of {access_token_id, user_id, client_id} for a refresh
 * token (used or not). Its only caller is the token route's refresh branch,
 * which needs `client_id` to build the new token's label BEFORE calling
 * runRefreshGrant; it grants nothing by itself (a revoked token found this
 * way is still refused by the grant -- see revoked-token-every-path.test.ts).
 */
export async function findAccessTokenForRefreshToken(
  supabase: SupabaseClient,
  rawRefreshToken: string
): Promise<{ accessTokenId: string; userId: string; clientId: string } | null> {
  const hash = sha256Hex(rawRefreshToken);
  const { data, error } = await supabase
    .from("mcp_oauth_refresh_tokens")
    .select("access_token_id, user_id, client_id")
    .eq("token_hash", hash)
    .maybeSingle();
  logDbError("findAccessTokenForRefreshToken select on mcp_oauth_refresh_tokens", error);
  if (!data) return null;
  const row = data as { access_token_id: string; user_id: string; client_id: string };
  return { accessTokenId: row.access_token_id, userId: row.user_id, clientId: row.client_id };
}

