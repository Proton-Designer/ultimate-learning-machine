import "server-only";
import { SignJWT } from "jose";
import { createClient as createSupabaseClient } from "@supabase/supabase-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";

/**
 * The short login the connector uses to act as one person: a session token signed here, per request, with no call to the
 * Auth server. It is what lets the database's row rules scope every read and write to that one person.
 *
 * HOW IT IS SIGNED: HS256 with the project's legacy shared secret (SUPABASE_LEGACY_JWT_SECRET). The project dashboard offers no
 * way to bring your own signing key, and still accepts tokens signed with the legacy secret (checked on the real project by the
 * lead, card 14s: accepted with the right secret, refused with a wrong one, an expired one or none).
 *
 * THE RISK, SAID PLAINLY: whoever holds that secret can sign in as ANY person. And if the project owner revokes the legacy key in
 * the dashboard, every connector call stops (the connector is then simply "off", see enabled.ts). Never log it, never send it to
 * the browser, never read it anywhere but here.
 *
 * `mintSessionJwt` signs whatever id it is given. Its caller must already have verified the token and that the person is still
 * active (active-user.ts); signing skips every check the Auth server would have made.
 *
 * ONE SEAM: everything goes through `mintSessionJwt`. Tests replace the signer with a fake (`setSessionSignerForTests`), and a
 * different way of signing can replace `defaultSigner` later without touching any caller.
 */
export const SESSION_TTL_SECONDS = 5 * 60;

/**
 * The claim that marks a session as the CONNECTOR's (an outside AI app acting as the person), as opposed to the person's own browser
 * session. The database reads it (supabase/migrations/20261202000300_connector_session_guard.sql): sessions with it can never create,
 * change or delete access tokens or authorization codes, which would let a read-only connector make itself a stronger one. The name
 * and the value `true` are written in that file too; change both together.
 */
export const CONNECTOR_SESSION_CLAIM = "ulm_connector";

export type SessionSigner = (userId: string) => Promise<string>;

let override: SessionSigner | null = null;

/** Test-only: replace the signer (null puts the real one back). */
export function setSessionSignerForTests(signer: SessionSigner | null): void {
  override = signer;
}

const defaultSigner: SessionSigner = async (userId) => {
  const secret = process.env.SUPABASE_LEGACY_JWT_SECRET?.trim();
  if (!secret) throw new Error("The connector's session secret is not set.");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (!url) throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL environment variable.");
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ role: "authenticated", aud: "authenticated", [CONNECTOR_SESSION_CLAIM]: true })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setIssuer(`${url.replace(/\/+$/, "")}/auth/v1`)
    .setSubject(userId)
    .setIssuedAt(now)
    .setExpirationTime(now + SESSION_TTL_SECONDS)
    .sign(new TextEncoder().encode(secret));
};

export async function mintSessionJwt(userId: string): Promise<string> {
  return (override ?? defaultSigner)(userId);
}

/** A client whose every request carries the minted session: the database applies that one person's row rules. */
export function buildUserScopedClient(jwt: string): SupabaseClient<Database> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url) throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL environment variable.");
  if (!anonKey) throw new Error("Missing NEXT_PUBLIC_SUPABASE_ANON_KEY environment variable.");

  return createSupabaseClient<Database>(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });
}
