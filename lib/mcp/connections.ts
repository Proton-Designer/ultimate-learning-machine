import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceRoleClient, serviceRoleConfigured } from "@/lib/supabase/service-role";
import { isTokenExpired, type McpScope } from "./tokens";

/**
 * The person's own view of the AI apps connected to their account (Settings, "Connected AI apps"), and the two ways to end them.
 *
 * WHO CAN DO WHAT. Everything here takes the person's id from the caller's session (the server action reads it once) and uses it in every
 * query as well as in the row rules: the list reads only that person's rows through the PERSON's own database session, and ending
 * writes only rows with that person's id. The server key is used for exactly two things: reading the name and website of the app that was
 * registered (the registration table has no person rule), and removing the app's renewal keys (the refresh-token table is written by the
 * server only). Both are limited to ids that belong to this person's own rows.
 *
 * ENDING a connection (lib steps below), in this order:
 *   0. the person's sign-in codes (all, or the app's) are deleted, used or not: an unused one can still be traded for a new token for two
 *      minutes, and without its row an exchange that is already running hands nothing out;
 *   1. the access token is marked revoked (it stops working at once: every connector request checks it);
 *   2. the app's renewal key rows are DELETED. The renewal step already refuses a revoked token, so (1) alone locks the app out; deleting the
 *      rows too means a later try is answered "unknown key" and not "key used twice" (which would, by design, also end the person's OTHER
 *      connections of the same app), and the renewal keys do not stay in the database for ever.
 * If either part fails the result says so (ok: false); nothing here ever says "ended" for a half-done job.
 */

export const SCOPE_WORDS: Readonly<Record<McpScope, string>> = {
  read: "Read your books, lessons, cards and review history",
  write: "Make changes for you in your library",
  jobs: "Do AI work for ULM, such as writing answer feedback and grading teach-backs",
};

/** Plain words for what a token may do, in a fixed order; a scope this code does not know is said as "something unknown" (never hidden). */
export function permissionWords(scopes: readonly string[]): string[] {
  const out: string[] = [];
  for (const scope of ["read", "write", "jobs"] as const) if (scopes.includes(scope)) out.push(SCOPE_WORDS[scope]);
  if (scopes.some((s) => s !== "read" && s !== "write" && s !== "jobs")) out.push("Something this version of ULM does not recognise");
  return out;
}

const LOOPBACK = new Set(["127.0.0.1", "[::1]", "::1", "localhost"]);

/** The website host(s) an app registered to be sent back to ("claude.ai"); an app on this computer is said as such. No path, no query. */
export function hostsFromRedirectUris(uris: readonly string[] | null | undefined): string[] {
  const hosts: string[] = [];
  for (const raw of uris ?? []) {
    let host: string;
    try {
      const u = new URL(raw);
      if (u.protocol !== "https:" && u.protocol !== "http:") {
        host = "an app on your device";
      } else {
        host = LOOPBACK.has(u.hostname) ? "an app on this computer" : u.hostname;
      }
    } catch {
      continue;
    }
    if (!hosts.includes(host)) hosts.push(host);
  }
  return hosts;
}

export interface ConnectionView {
  id: string;
  /** What the person will recognise: the name the app gave when it registered, else the label of the token. */
  appName: string;
  /** The website(s) the app is run from, or null when unknown. */
  host: string | null;
  permissions: string[];
  createdAt: string;
  lastUsedAt: string | null;
  /** Its access token has run out but the app still holds an unused renewal key, so it can get a new one at any time. */
  dormant: boolean;
}

type Person = SupabaseClient;
type Server = SupabaseClient | null;

export interface ConnectionDeps {
  /** The person's OWN database session (row rules apply). */
  person: Person;
  /** The server's key, or null when it is not set up. */
  service: Server;
  /** From the session, once. */
  userId: string;
  now?: Date;
}

interface TokenRow {
  id: string;
  label: string | null;
  scopes: string[] | null;
  created_at: string;
  last_used_at: string | null;
  expires_at: string | null;
  client_kind: string | null;
}

function fallbackName(label: string | null, kind: string | null): string {
  const cleaned = (label ?? "").replace(/^OAuth:\s*/i, "").trim();
  if (cleaned && cleaned !== "unnamed connector") return cleaned;
  return kind === "pat" ? "A personal token" : "An app that did not give a name";
}

export type ListResult = { ok: true; connections: ConnectionView[] } | { ok: false };

/**
 * Every connection that can still reach the person's account: an access token that is not revoked and either has not run out, or has run
 * out but still has an UNUSED renewal key (the renewal step looks only at "revoked", never at the expiry, so such an app can come back at any
 * time and must be shown and be endable). Newest first. Another person's rows never appear (id filter and row rules).
 */
export async function listConnections(deps: ConnectionDeps): Promise<ListResult> {
  const { person, service, userId } = deps;
  const now = deps.now ?? new Date();
  const tokens = await person
    .from("mcp_access_tokens")
    .select("id, label, scopes, created_at, last_used_at, expires_at, client_kind")
    .eq("user_id", userId)
    .is("revoked_at", null)
    .order("created_at", { ascending: false });
  if (tokens.error || !tokens.data) return { ok: false };
  const candidates = tokens.data as TokenRow[];
  if (candidates.length === 0) return { ok: true, connections: [] };

  // the renewal keys (readable by the person): which registered app each token belongs to, and whether an unused key is left
  const links = await person
    .from("mcp_oauth_refresh_tokens")
    .select("access_token_id, client_id, rotated_at")
    .eq("user_id", userId)
    .in(
      "access_token_id",
      candidates.map((t) => t.id),
    );
  const expired = (t: TokenRow) => isTokenExpired(t.expires_at, now);
  // without the keys an expired token cannot be judged; saying "none" could hide a way back in, so say "could not load" instead
  if ((links.error || !links.data) && candidates.some(expired)) return { ok: false };
  const clientOf = new Map<string, string>();
  const renewable = new Set<string>();
  for (const l of (links.data ?? []) as { access_token_id: string; client_id: string; rotated_at: string | null }[]) {
    clientOf.set(l.access_token_id, l.client_id);
    if (l.rotated_at === null) renewable.add(l.access_token_id);
  }
  const live = candidates.filter((t) => !expired(t) || renewable.has(t.id));
  if (live.length === 0) return { ok: true, connections: [] };

  // the app's name and website come from its registration (server only), for the apps of these tokens
  const names = new Map<string, { name: string | null; hosts: string[] }>();
  const clientIds = [...new Set(live.map((t) => clientOf.get(t.id)).filter((c): c is string => !!c))];
  if (service && clientIds.length > 0) {
    try {
      const clients = await service.from("mcp_oauth_clients").select("client_id, client_name, redirect_uris").in("client_id", clientIds);
      if (!clients.error && clients.data) {
        for (const c of clients.data as { client_id: string; client_name: string | null; redirect_uris: string[] | null }[]) {
          names.set(c.client_id, { name: c.client_name?.trim() || null, hosts: hostsFromRedirectUris(c.redirect_uris) });
        }
      }
    } catch {
      // the name and website are a courtesy: the list is still right without them
    }
  }

  return {
    ok: true,
    connections: live.map((t) => {
      const client = names.get(clientOf.get(t.id) ?? "");
      return {
        id: t.id,
        appName: client?.name ?? fallbackName(t.label, t.client_kind),
        host: client && client.hosts.length > 0 ? client.hosts.join(", ") : null,
        permissions: permissionWords(t.scopes ?? []),
        createdAt: t.created_at,
        lastUsedAt: t.last_used_at,
        dormant: expired(t),
      };
    }),
  };
}

export interface EndResult {
  ok: boolean;
  /** How many connections were ended by this call. */
  ended: number;
  message: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COULD_NOT = "That didn't work, so the app may still be connected. Try again.";

/** How many rounds of "revoke again, look again" before giving up and saying it did not work. */
const MAX_ROUNDS = 10;

/** Removes the person's renewal keys (all of them, or those of the given tokens). Needs the server key. */
async function deleteRenewalKeys(service: Server, userId: string, tokenIds: string[] | null): Promise<boolean> {
  if (!service) return false;
  try {
    let q = service.from("mcp_oauth_refresh_tokens").delete().eq("user_id", userId);
    if (tokenIds !== null) q = q.in("access_token_id", tokenIds);
    const { error } = await q;
    return !error;
  } catch {
    return false;
  }
}

/**
 * Removes the person's sign-in codes, all or those of the apps, USED OR NOT: an unused one can still be traded for a token, and a used one may
 * belong to an exchange that is still running (the token route looks for its code row again after minting and hands nothing out if it is gone).
 */
async function deleteSignInCodes(service: Server, userId: string, clientIds: string[] | null): Promise<boolean> {
  if (!service) return false;
  try {
    let q = service.from("mcp_oauth_codes").delete().eq("user_id", userId);
    if (clientIds !== null) q = q.in("client_id", clientIds);
    const { error } = await q;
    return !error;
  } catch {
    return false;
  }
}

/** Does the person have renewal keys at all (read through their own session)? Null = could not tell. */
async function hasRenewalKeys(person: Person, userId: string, tokenIds: string[] | null): Promise<boolean | null> {
  let q = person.from("mcp_oauth_refresh_tokens").select("id", { count: "exact", head: true }).eq("user_id", userId);
  if (tokenIds !== null) q = q.in("access_token_id", tokenIds);
  const { count, error } = await q;
  if (error) return null;
  return (count ?? 0) > 0;
}

async function hasSignInCodes(person: Person, userId: string, clientIds: string[] | null): Promise<boolean | null> {
  let q = person.from("mcp_oauth_codes").select("id", { count: "exact", head: true }).eq("user_id", userId);
  if (clientIds !== null) q = q.in("client_id", clientIds);
  const { count, error } = await q;
  if (error) return null;
  return (count ?? 0) > 0;
}

/** Gets the sign-in codes out of the way (nothing to do is fine, without needing the server key). False = they may still be there. */
async function clearSignInCodes(deps: ConnectionDeps, clientIds: string[] | null): Promise<boolean> {
  if (clientIds !== null && clientIds.length === 0) return true;
  const has = await hasSignInCodes(deps.person, deps.userId, clientIds);
  if (has === null) return false;
  return !has || deleteSignInCodes(deps.service, deps.userId, clientIds);
}

/** Marks tokens revoked with the person's own session (all of the person's, or the given ones). Null = the database refused. */
async function revoke(deps: ConnectionDeps, tokenIds: string[] | null): Promise<number | null> {
  let q = deps.person
    .from("mcp_access_tokens")
    .update({ revoked_at: (deps.now ?? new Date()).toISOString() })
    .eq("user_id", deps.userId)
    .is("revoked_at", null);
  if (tokenIds !== null) q = q.in("id", tokenIds);
  const { data, error } = await q.select("id");
  return error ? null : (data ?? []).length;
}

/** Is a token of the person (or one of the given ones) still not revoked? Null = could not tell. */
async function stillLive(person: Person, userId: string, tokenIds: string[] | null): Promise<boolean | null> {
  let q = person.from("mcp_access_tokens").select("id").eq("user_id", userId).is("revoked_at", null);
  if (tokenIds !== null) q = q.in("id", tokenIds);
  const { data, error } = await q.limit(1);
  if (error || !data) return null;
  return data.length > 0;
}

type KeyRow = { access_token_id: string; client_id: string; rotated_at: string | null };

async function keysOf(person: Person, userId: string, tokenIds: string[]): Promise<KeyRow[] | null> {
  const { data, error } = await person.from("mcp_oauth_refresh_tokens").select("access_token_id, client_id, rotated_at").eq("user_id", userId).in("access_token_id", tokenIds);
  return error || !data ? null : (data as KeyRow[]);
}

/**
 * The tokens that came out of a renewal of the given token's keys. The renewal step marks the used key and makes the new token and key in ONE
 * transaction, so the new key's creation time is exactly the used key's "used at" time (same app, same person).
 */
async function successorsOf(person: Person, userId: string, key: KeyRow): Promise<string[] | null> {
  if (key.rotated_at === null) return [];
  const { data, error } = await person.from("mcp_oauth_refresh_tokens").select("access_token_id").eq("user_id", userId).eq("client_id", key.client_id).eq("created_at", key.rotated_at);
  return error || !data ? null : (data as { access_token_id: string }[]).map((r) => r.access_token_id);
}

const CUT_OFF_ONE = "The app was cut off, but we could not finish clearing its sign-in keys. Try again.";
const CUT_OFF_ALL = "The apps were cut off, but we could not finish clearing their sign-in keys. Try again.";
// while a sign-in code may remain, an app can still trade it for a new connection, so nothing here says "cut off"
const CODES_LEFT_ONE = "Access was ended, but we could not remove a sign-in the app may have started, so it could connect again within two minutes. Press End again.";
const CODES_LEFT_ALL = "Access was ended, but we could not remove sign-ins that may have been started, so an app could connect again within two minutes. Press End all again.";

/**
 * End ONE of the person's connections. Idempotent: one that is already ended, or is not theirs, ends nothing and says so.
 *
 * A renewal can be in flight (or have happened since the screen was drawn): after the revoke, every token that came out of this token's keys
 * is followed and revoked too, until no new one appears. A renewal that is already running holds the old token's row, so the revoke waits for
 * it and then sees its new token; a renewal that starts later sees the revoked token and gets nothing.
 */
export async function endConnection(deps: ConnectionDeps, tokenId: string): Promise<EndResult> {
  const { person, service, userId } = deps;
  if (typeof tokenId !== "string" || !UUID.test(tokenId)) return { ok: false, ended: 0, message: "That connection could not be found." };

  // the sign-in codes of this app first, so no new token can be traded for one while we work
  const first = await keysOf(person, userId, [tokenId]);
  if (first === null) return { ok: false, ended: 0, message: COULD_NOT };
  const apps = [...new Set(first.map((k) => k.client_id))];
  let codesCleared = await clearSignInCodes(deps, apps);

  let ended = 0;
  const family = [tokenId];
  let fresh = [tokenId];
  for (let round = 0; fresh.length > 0; round++) {
    if (round >= MAX_ROUNDS) return { ok: false, ended, message: COULD_NOT };
    const n = await revoke(deps, fresh);
    if (n === null) return { ok: false, ended, message: COULD_NOT };
    ended += n;
    // a revoke that changed nothing while the token is still live was refused (no right to the row): nothing else may be done for it
    if (n === 0 && (await stillLive(person, userId, fresh)) !== false) return { ok: false, ended, message: COULD_NOT };
    const keys = await keysOf(person, userId, fresh);
    if (keys === null) return { ok: false, ended, message: COULD_NOT };
    const next: string[] = [];
    for (const k of keys) {
      const after = await successorsOf(person, userId, k);
      if (after === null) return { ok: false, ended, message: COULD_NOT };
      for (const id of after) {
        if (family.includes(id)) continue;
        family.push(id);
        next.push(id);
      }
    }
    fresh = next;
  }

  // once more if the codes could not be removed at the start; while they may remain the renewal keys are KEPT, because they are how pressing
  // again (here or in another tab) knows which app's codes to remove
  const secondTry = !codesCleared;
  if (secondTry) codesCleared = await clearSignInCodes(deps, apps);
  if (!codesCleared) return { ok: false, ended, message: CODES_LEFT_ONE };

  const has = await hasRenewalKeys(person, userId, family);
  if (has === null) return { ok: false, ended, message: COULD_NOT };
  if (has && !(await deleteRenewalKeys(service, userId, family))) return { ok: false, ended, message: CUT_OFF_ONE };

  // and look once more: nothing of this connection may be left live
  const late = await revoke(deps, family);
  if (late === null || (await stillLive(person, userId, family)) !== false) return { ok: false, ended, message: COULD_NOT };
  ended += late;
  if (ended === 0) return { ok: true, ended: 0, message: "That connection was already ended." };
  // a code that could only be removed at the end may have been traded in between: that would show as a new connection of the app
  if (secondTry) return { ok: true, ended: 1, message: "Ended. If a new connection from this app shows in the list, end it too." };
  return { ok: true, ended: 1, message: "Ended. That app can no longer use your ULM account, and it cannot sign in again unless you connect it again." };
}

/** End EVERY connection of the person (also used after a password change). Nothing is said to have worked unless every part did. */
export async function endAllConnections(deps: ConnectionDeps): Promise<EndResult> {
  const { person, service, userId } = deps;
  // the sign-in codes first, so no new token can be traded for one while we work
  let codesCleared = await clearSignInCodes(deps, null);

  // revoke, and revoke again until nothing new turns up (a renewal that was running makes a new token the first statement cannot see)
  let ended = 0;
  for (let round = 0; ; round++) {
    if (round >= MAX_ROUNDS) return { ok: false, ended, message: COULD_NOT };
    const n = await revoke(deps, null);
    if (n === null) return { ok: false, ended, message: COULD_NOT };
    ended += n;
    if (n === 0) {
      const live = await stillLive(person, userId, null);
      if (live === null) return { ok: false, ended, message: COULD_NOT };
      if (!live) break;
      // live, yet nothing changed: a renewal that finished while the revoke waited for the old row (it revokes that row itself, and its new
      // token is only seen next round), or a revoke the database refuses, which the round limit ends as a failure
    }
  }

  // once more if the codes could not be removed at the start: before the last revoke, so whatever was traded in between is ended by it
  if (!codesCleared) codesCleared = await clearSignInCodes(deps, null);

  const has = await hasRenewalKeys(person, userId, null);
  if (has === null) return { ok: false, ended, message: COULD_NOT };
  if (has && !(await deleteRenewalKeys(service, userId, null))) return { ok: false, ended, message: codesCleared ? CUT_OFF_ALL : CODES_LEFT_ALL };

  // after the keys are gone, revoke once more: a renewal that committed in between left a new token whose keys we have just removed
  const late = await revoke(deps, null);
  if (late === null || (await stillLive(person, userId, null)) !== false) return { ok: false, ended, message: COULD_NOT };
  ended += late;
  if (!codesCleared) return { ok: false, ended, message: CODES_LEFT_ALL };
  if (ended === 0) return { ok: true, ended: 0, message: "There was nothing to end." };
  return {
    ok: true,
    ended,
    message: ended === 1 ? "Ended the one connection. That app can no longer use your ULM account." : `Ended all ${ended} connections. Those apps can no longer use your ULM account.`,
  };
}

/** The server key for the two server-only steps, or null when it is not set up (never throws; the caller treats null as "cannot clear renewal keys"). */
export function serviceForConnections(): SupabaseClient | null {
  try {
    if (!serviceRoleConfigured()) return null;
    return createServiceRoleClient() as unknown as SupabaseClient;
  } catch {
    return null;
  }
}

/** For the password change: end every connection of the person; a thrown error is a failure (never "nothing to end"). */
export async function endAllConnectionsSafely(person: SupabaseClient, userId: string): Promise<EndResult> {
  try {
    return await endAllConnections({ person, service: serviceForConnections(), userId });
  } catch {
    return { ok: false, ended: 0, message: COULD_NOT };
  }
}
