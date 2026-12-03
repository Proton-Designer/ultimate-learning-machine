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
 * ENDING a connection has two parts, in this order:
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

/** The person's live connections: not revoked, not expired, newest first. Another person's rows never appear (id filter and row rules). */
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
  const live = (tokens.data as TokenRow[]).filter((t) => !isTokenExpired(t.expires_at, now));
  if (live.length === 0) return { ok: true, connections: [] };

  // which registered app each token belongs to: through the renewal keys (readable by the person), then the registration (server only)
  const clientOf = new Map<string, string>();
  const names = new Map<string, { name: string | null; hosts: string[] }>();
  const links = await person
    .from("mcp_oauth_refresh_tokens")
    .select("access_token_id, client_id")
    .eq("user_id", userId)
    .in(
      "access_token_id",
      live.map((t) => t.id),
    );
  if (!links.error && links.data) for (const l of links.data as { access_token_id: string; client_id: string }[]) clientOf.set(l.access_token_id, l.client_id);
  const clientIds = [...new Set(clientOf.values())];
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

/** Part 2 of ending: delete the renewal keys of this person (all of them, or those of one token). Needs the server key. */
async function deleteRenewalKeys(service: Server, userId: string, accessTokenId: string | null): Promise<boolean> {
  if (!service) return false;
  try {
    let q = service.from("mcp_oauth_refresh_tokens").delete().eq("user_id", userId);
    if (accessTokenId !== null) q = q.eq("access_token_id", accessTokenId);
    const { error } = await q;
    return !error;
  } catch {
    return false;
  }
}

/** Does this person have renewal keys at all? (read through their own session). Null = could not tell. */
async function hasRenewalKeys(person: Person, userId: string, accessTokenId: string | null): Promise<boolean | null> {
  let q = person.from("mcp_oauth_refresh_tokens").select("id", { count: "exact", head: true }).eq("user_id", userId);
  if (accessTokenId !== null) q = q.eq("access_token_id", accessTokenId);
  const { count, error } = await q;
  if (error) return null;
  return (count ?? 0) > 0;
}

/** After a revoke that changed no row: is a live token of the person still there (so the revoke did not take)? Null = could not tell. */
async function stillLive(person: Person, userId: string, tokenId: string | null): Promise<boolean | null> {
  let q = person.from("mcp_access_tokens").select("id").eq("user_id", userId).is("revoked_at", null);
  if (tokenId !== null) q = q.eq("id", tokenId);
  const { data, error } = await q.limit(1);
  if (error || !data) return null;
  return data.length > 0;
}

/** End ONE of the person's connections. Idempotent: one that is already ended, or is not theirs, ends nothing and says so. */
export async function endConnection(deps: ConnectionDeps, tokenId: string): Promise<EndResult> {
  const { person, service, userId } = deps;
  if (typeof tokenId !== "string" || !UUID.test(tokenId)) return { ok: false, ended: 0, message: "That connection could not be found." };
  const revoked = await person
    .from("mcp_access_tokens")
    .update({ revoked_at: (deps.now ?? new Date()).toISOString() })
    .eq("id", tokenId)
    .eq("user_id", userId)
    .is("revoked_at", null)
    .select("id");
  if (revoked.error) return { ok: false, ended: 0, message: COULD_NOT };
  const ended = (revoked.data ?? []).length;
  // renewal keys are only cleared for a token that really is revoked: a refused revoke (no right to the row) changes no row, and must not
  // be followed by taking its keys away
  if (ended === 0 && (await stillLive(person, userId, tokenId)) !== false) return { ok: false, ended: 0, message: COULD_NOT };

  const has = await hasRenewalKeys(person, userId, tokenId);
  if (has === null) return { ok: false, ended, message: COULD_NOT };
  if (has && !(await deleteRenewalKeys(service, userId, tokenId))) {
    return { ok: false, ended, message: "The app was cut off, but we could not finish clearing its sign-in keys. Try again." };
  }
  if (ended === 0) return { ok: true, ended: 0, message: "That connection was already ended." };
  return { ok: true, ended, message: "Ended. That app can no longer use your ULM account, and it cannot sign in again unless you connect it again." };
}

/** End EVERY connection of the person (also used after a password change). Same two parts; nothing is said to have worked unless both did. */
export async function endAllConnections(deps: ConnectionDeps): Promise<EndResult> {
  const { person, service, userId } = deps;
  const revoked = await person
    .from("mcp_access_tokens")
    .update({ revoked_at: (deps.now ?? new Date()).toISOString() })
    .eq("user_id", userId)
    .is("revoked_at", null)
    .select("id");
  if (revoked.error) return { ok: false, ended: 0, message: COULD_NOT };
  const ended = (revoked.data ?? []).length;
  if (ended === 0 && (await stillLive(person, userId, null)) !== false) return { ok: false, ended: 0, message: COULD_NOT };

  const has = await hasRenewalKeys(person, userId, null);
  if (has === null) return { ok: false, ended, message: COULD_NOT };
  if (has && !(await deleteRenewalKeys(service, userId, null))) {
    return { ok: false, ended, message: "The apps were cut off, but we could not finish clearing their sign-in keys. Try again." };
  }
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
