import "server-only";
import { randomBytes, createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * MCP personal-access tokens (PATs) — generation, hashing, scope checks, and
 * the CRUD/verification queries against `mcp_access_tokens`
 * (supabase/migrations/130_mcp_access.sql).
 *
 * UNTYPED `SupabaseClient` ON PURPOSE, same as lib/ai/resolve-key.ts: this
 * module is used both by the Settings actions (which have a `Database`-typed
 * client from requireUser(), assignable here without a cast) and by L3's
 * future MCP route (which will not). Typing against the generated
 * `Database` would also be a lie until migration 130 is applied and the
 * types regenerated — see apply-migration.sh's own rule against hand-typing
 * tables that don't exist in the real database yet.
 *
 * HASHED, NOT ENCRYPTED. Unlike lib/ai/encryption.ts's DeepSeek keys (which
 * the app must hand back in plaintext to a third party), nothing downstream
 * of issuing a PAT ever needs the raw value again — only a match/no-match
 * verdict. sha256 has no decrypt path, which is the point: there must never
 * be a way to recover a token's plaintext from this table, even for us.
 */

export const MCP_SCOPES = ["read", "write", "jobs"] as const;
export type McpScope = (typeof MCP_SCOPES)[number];
/** The scopes an OAuth client (Claude, ChatGPT, ...) may request and the metadata advertises: all three. */
export const OAUTH_SCOPES: readonly McpScope[] = MCP_SCOPES;

/** What minted a token (migration 215's CHECK). Descriptive only -- scopes still decide what a token may do. */
export const MCP_CLIENT_KINDS = ["pat", "mcp_oauth", "agent"] as const;
export type McpClientKind = (typeof MCP_CLIENT_KINDS)[number];

/**
 * P4-12: at most this many LIVE (not revoked, not expired) tokens per user.
 * Duplicated in migration 215's `mcp_access_tokens_enforce_live_cap` trigger,
 * which is the real guarantee (it also covers direct PostgREST inserts and
 * concurrent creates); this constant only lets createAccessToken refuse
 * early with a friendly message. Change both together.
 */
export const MAX_LIVE_TOKENS_PER_USER = 20;
/** The trigger's RAISE message prefix (migration 215). Change both together. */
const TOKEN_CAP_DB_ERROR_PREFIX = "mcp_token_cap:";
const TOKEN_CAP_MESSAGE = `You already have ${MAX_LIVE_TOKENS_PER_USER} active tokens, which is the limit. Revoke one you no longer use in Settings, then try again.`;

/** P4-12: lifetime of an OAuth-minted access token. The token endpoint reports it as `expires_in`. */
export const OAUTH_ACCESS_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;

export interface McpTokenStatus {
  id: string;
  label: string | null;
  last4: string;
  scopes: McpScope[];
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  /** Null = never expires (migration 215). */
  expiresAt: string | null;
  clientKind: McpClientKind;
}

/**
 * A token whose `expires_at` is at or before `now` is dead, exactly like a
 * revoked one. NULL never expires. An instant comparison, never a calendar
 * date, so there is no timezone question here.
 */
export function isTokenExpired(expiresAt: string | null | undefined, now: Date = new Date()): boolean {
  if (!expiresAt) return false;
  const t = Date.parse(expiresAt);
  // An unparseable value is treated as expired: fail closed on an auth check.
  return Number.isNaN(t) || t <= now.getTime();
}

const TOKEN_PREFIX = "ulm_pat_";

/**
 * The prefix is deliberate (per the task brief): it makes a leaked credential
 * greppable in logs/diffs and recognisable to secret-scanners that match on
 * known prefixes, the same reason GitHub/Stripe/etc. prefix their own tokens.
 */
export function generateRawToken(): string {
  return TOKEN_PREFIX + randomBytes(32).toString("base64url");
}

/** sha256, hex. One-way — see the file header. */
export function hashToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

/** Never store or display more than this — same rule as lib/ai/encryption.ts's last4. */
export function last4(rawToken: string): string {
  return rawToken.slice(-4);
}

/**
 * Constant-time string comparison — COPIED from app/api/cron/ping/route.ts's
 * `timingSafeEqual`, not reimplemented, per the task brief ("it already does
 * this correctly"). Used as the final match check in `verifyAccessToken`
 * below, after the DB has already found a candidate row by indexed hash
 * equality. That index lookup is not itself a timing hazard — sha256(token)
 * is a one-way hash of 256 random bits, not a secret being compared byte by
 * byte — but this is the check that keeps it true even if a future caller
 * ever loosens the lookup (e.g. to a prefix scan), which is exactly the kind
 * of change that would reintroduce the hazard silently.
 */
export function timingSafeEqualStrings(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Shape validation for a scopes array before it ever reaches the DB's own
 * `check` constraint (supabase/migrations/130_mcp_access.sql) — same
 * "reject early with a sentence a user can act on" posture as
 * lib/ai/providers.ts's validateKeyShape. Non-empty is required: a token
 * with no scopes is issuable but useless, and a useless-looking "it's
 * connected" state is exactly the silent-absence failure this codebase keeps
 * finding (see lib/ai/providers.ts's own comment history).
 */
export function validateScopes(scopes: string[]): string | null {
  if (scopes.length === 0) return "Pick at least one permission.";
  for (const s of scopes) {
    if (!isMcpScope(s)) return `Unknown permission: "${s}".`;
  }
  return null;
}

export function isMcpScope(value: string): value is McpScope {
  return (MCP_SCOPES as readonly string[]).includes(value);
}

/** Does this token carry the permission a tool call needs? */
export function tokenHasScope(scopes: McpScope[], required: McpScope): boolean {
  return scopes.includes(required);
}

/**
 * The only operations a `jobs` scope grants (queued-work agent, migration 277): list the person's jobs, and claim / submit / fail them.
 * The agent that works those jobs reads third-party text (an announcement, a syllabus), so a token minted for it must not be able to
 * do anything else, however the text tries to steer it. Operation strings are `<domain>.<entity>.<action>` / `.read` as the dispatcher computes them.
 */
export const JOBS_SCOPE_OPERATIONS: ReadonlySet<string> = new Set(["agent.job.read", "agent.job.claim", "agent.job.submit", "agent.job.fail"]);

/**
 * The dispatcher's scope gate. A token passes when it carries the scope the tool needs (`read` for reads, `write` for writes), or when
 * it carries `jobs` and the operation is one of that scope's own operations. `jobs` never widens anything else: a `jobs`-only token is
 * refused on every other read and write call.
 */
export function tokenAllowsOperation(scopes: McpScope[], required: McpScope, operation: string): boolean {
  if (required !== "jobs" && scopes.includes(required)) return true;
  return scopes.includes("jobs") && JOBS_SCOPE_OPERATIONS.has(operation);
}

interface TokenRow {
  id: string;
  user_id: string;
  token_hash: string;
  token_last4: string;
  label: string | null;
  scopes: string[];
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
  expires_at: string | null;
  client_kind: string | null;
}

const TOKEN_COLUMNS = "id, user_id, token_hash, token_last4, label, scopes, created_at, last_used_at, revoked_at, expires_at, client_kind";

function toClientKind(value: string | null | undefined): McpClientKind {
  return (MCP_CLIENT_KINDS as readonly string[]).includes(value ?? "") ? (value as McpClientKind) : "pat";
}

function toStatus(row: TokenRow): McpTokenStatus {
  return {
    id: row.id,
    label: row.label,
    last4: row.token_last4,
    scopes: row.scopes.filter(isMcpScope),
    createdAt: row.created_at,
    lastUsedAt: row.last_used_at,
    revokedAt: row.revoked_at,
    expiresAt: row.expires_at ?? null,
    clientKind: toClientKind(row.client_kind),
  };
}

export interface CreateTokenResult {
  ok: boolean;
  message: string;
  /** Present only on success. The ONLY time the raw token exists outside this function's own stack frame. */
  token?: string;
  status?: McpTokenStatus;
}

export interface CreateTokenOptions {
  /** ISO instant; must be in the future. Omitted/null = never expires. */
  expiresAt?: string | null;
  /** Defaults to "pat" (a Settings-created token). */
  clientKind?: McpClientKind;
}

/**
 * Mints and stores a new PAT. The raw token is returned exactly once, here —
 * no function in this module ever reads one back out of the database, by
 * construction (there is no column to read it from).
 */
export async function createAccessToken(
  supabase: SupabaseClient,
  userId: string,
  label: string | undefined,
  scopes: McpScope[],
  options: CreateTokenOptions = {},
): Promise<CreateTokenResult> {
  const scopeError = validateScopes(scopes);
  if (scopeError) return { ok: false, message: scopeError };

  const expiresAt = options.expiresAt ?? null;
  if (expiresAt !== null && isTokenExpired(expiresAt)) {
    return { ok: false, message: "A token's expiry has to be in the future." };
  }
  const clientKind = options.clientKind ?? "pat";

  // Friendly early refusal. The migration-215 trigger is the real guarantee
  // (covers concurrent creates and direct PostgREST inserts); its error is
  // mapped to the same message below.
  const liveCount = await countLiveTokens(supabase, userId);
  if (liveCount === null) return { ok: false, message: "Couldn't create a token. Try again." };
  if (liveCount >= MAX_LIVE_TOKENS_PER_USER) return { ok: false, message: TOKEN_CAP_MESSAGE };

  const rawToken = generateRawToken();
  const { data, error } = await supabase
    .from("mcp_access_tokens")
    .insert({
      user_id: userId,
      token_hash: hashToken(rawToken),
      token_last4: last4(rawToken),
      label: label?.trim() || null,
      scopes,
      expires_at: expiresAt,
      client_kind: clientKind,
    })
    .select(TOKEN_COLUMNS)
    .single();
  if (error && typeof error.message === "string" && error.message.includes(TOKEN_CAP_DB_ERROR_PREFIX)) {
    return { ok: false, message: TOKEN_CAP_MESSAGE };
  }
  if (error || !data) return { ok: false, message: "Couldn't create a token. Try again." };

  return { ok: true, message: "Token created.", token: rawToken, status: toStatus(data as TokenRow) };
}

/** Live = not revoked and not expired. Null on a query error (the caller refuses rather than guessing). Per-user counts are tiny, so expiry is filtered here rather than in a PostgREST `or` filter. */
async function countLiveTokens(supabase: SupabaseClient, userId: string): Promise<number | null> {
  const { data, error } = await supabase.from("mcp_access_tokens").select("id, expires_at").eq("user_id", userId).is("revoked_at", null);
  if (error || !Array.isArray(data)) return null;
  const now = new Date();
  return (data as { expires_at: string | null }[]).filter((r) => !isTokenExpired(r.expires_at, now)).length;
}

/** Every token this user has ever created, revoked ones included — see migration 130's header on why revoked rows stay listed. */
export async function listAccessTokens(supabase: SupabaseClient, userId: string): Promise<McpTokenStatus[]> {
  const { data, error } = await supabase
    .from("mcp_access_tokens")
    .select(TOKEN_COLUMNS)
    .eq("user_id", userId)
    .order("created_at", { ascending: false });
  if (error || !data) return [];
  return (data as TokenRow[]).map(toStatus);
}

export interface RevokeResult {
  ok: boolean;
  message: string;
}

/** Idempotent: revoking an already-revoked (or nonexistent/not-yours) token is not an error. */
export async function revokeAccessToken(supabase: SupabaseClient, userId: string, tokenId: string): Promise<RevokeResult> {
  const { error } = await supabase
    .from("mcp_access_tokens")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", tokenId)
    .eq("user_id", userId)
    .is("revoked_at", null);
  if (error) return { ok: false, message: "Couldn't revoke that token. Try again." };
  return { ok: true, message: "Token revoked." };
}

export interface VerifiedToken {
  userId: string;
  tokenId: string;
  scopes: McpScope[];
}

/**
 * Read-only check: does this raw token identify a live (non-revoked) row,
 * and — if a scope was required — does that row carry it? Never writes
 * `last_used_at`; that is `touchLastUsed` below, called separately by
 * whoever actually completes the request, so a verification alone (e.g. a
 * failed downstream call, or code that double-checks before acting) doesn't
 * misrepresent "looked at" as "used".
 *
 * R4a (PROGRAM-PLAN.md): this function is what a future MCP route (L3) will
 * call to decide who a bearer token belongs to before minting the locally-
 * signed ES256 session JWT for that user. A deliberately SEPARATE, explicit
 * step — not done here — must confirm that `auth.users` row is still real
 * and active, since this lookup bypasses GoTrue entirely and GoTrue's own
 * banned/deleted checks never run on this path.
 */
/**
 * SERVICE-ROLE CLIENT REQUIRED — this is the one legitimate service-role use
 * in this whole system, and it's legitimate for a specific reason: at this
 * point we do not yet know which user the request is for, so there is no
 * `userId` to build a cookie/RLS-scoped client around. RLS's own `auth.uid()
 * = user_id` policies would make an RLS-scoped lookup unable to find ANY
 * row, for ANY token, which is indistinguishable from "every token is
 * invalid" — not a safe failure mode for an auth check. L3's route must pass
 * a service-role client here and ONLY here; everything downstream of a
 * successful verify (the minted per-user JWT, the RLS-scoped client built
 * from it) goes back to being user-scoped immediately.
 */
export async function verifyAccessToken(
  supabase: SupabaseClient,
  rawToken: string,
  requiredScope?: McpScope,
): Promise<VerifiedToken | null> {
  const hash = hashToken(rawToken);
  const { data, error } = await supabase
    .from("mcp_access_tokens")
    .select(TOKEN_COLUMNS)
    .eq("token_hash", hash)
    .maybeSingle();
  if (error || !data) return null;

  const row = data as TokenRow;
  // Belt-and-suspenders re-check of the exact value the query already
  // filtered on — see timingSafeEqualStrings's own comment for why this
  // guards future callers, not today's query.
  if (!timingSafeEqualStrings(hash, row.token_hash)) return null;
  if (row.revoked_at) return null;
  if (isTokenExpired(row.expires_at)) return null; // P4-12: expired is as dead as revoked

  const scopes = row.scopes.filter(isMcpScope);
  if (requiredScope && !tokenHasScope(scopes, requiredScope)) return null;

  return { userId: row.user_id, tokenId: row.id, scopes };
}


/**
 * L7's fire-time scope check (the scheduler's own non-negotiable
 * requirement #2 — team-lead: "the token's scope is checked at fire time,
 * not at schedule time. If the owner revokes a token, everything it
 * scheduled must stop working immediately"). Checks `revoked_at` AND
 * `expires_at`: a revoked or expired token's scheduled actions must be
 * DENIED, not silently keep firing with stale scopes.
 *
 * Keyed by `tokenId`, not the raw token — a scheduled action only ever
 * stores the id (migration 130's own design: there is no column anywhere
 * that could recover a raw token's plaintext, by construction). This is
 * NOT an authentication check (proving possession of a secret) the way
 * `verifyAccessToken` is — it's a live-state lookup for a token that
 * already authorized creating the schedule, which is exactly why a
 * service-role, id-keyed lookup is the right shape here, same posture
 * `verifyAccessToken`'s own header takes on using service-role because no
 * userId is known yet.
 */
export async function getLiveTokenById(supabase: SupabaseClient, tokenId: string): Promise<{ userId: string; scopes: McpScope[] } | null> {
  const { data, error } = await supabase.from("mcp_access_tokens").select("user_id, scopes, revoked_at, expires_at").eq("id", tokenId).maybeSingle();
  if (error || !data) return null;
  const row = data as { user_id: string; scopes: string[]; revoked_at: string | null; expires_at?: string | null };
  if (row.revoked_at) return null;
  if (isTokenExpired(row.expires_at)) return null; // P4-12: an expired token stops authorizing its scheduled actions too
  return { userId: row.user_id, scopes: row.scopes.filter(isMcpScope) };
}

/** Records that a verified token was actually used. Best-effort — a failure here must never fail the request it's recording. */
export async function touchLastUsed(supabase: SupabaseClient, tokenId: string): Promise<void> {
  // .is(revoked_at, null) — P4-11 sweep: a token revoked mid-request must not
  // show "last used" after its revocation in Settings.
  await supabase.from("mcp_access_tokens").update({ last_used_at: new Date().toISOString() }).eq("id", tokenId).is("revoked_at", null);
}
