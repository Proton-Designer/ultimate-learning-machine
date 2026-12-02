import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { isUserActive } from "./active-user";
import { buildUserScopedClient, mintSessionJwt } from "./session";
import { verifyAccessToken, type McpScope } from "./tokens";

/**
 * THE ONE WAY the connector becomes a person: verify the token, check the person is still active, only then sign a short session.
 *
 *   1. verifyAccessToken: the token exists (by its hash), is not revoked, not expired, carries the required scope;
 *   2. isUserActive: the person still exists and is not banned (a deleted or banned person's token stops working at once);
 *   3. mintSessionJwt: the short signed session for THAT person's id (never an id from the request), and a client that sends it.
 *
 * `mintSessionJwt` signs whatever id it is given and skips every check the auth service would have made, so nothing but this
 * file may import it (a source guard, lib/auth/source-guards.ts findSessionSignerImports, fails the build of the tests otherwise).
 * Every failure answers the same way (`null`): a caller cannot tell a bad token from an inactive person.
 *
 * `serviceClient` is the server-key client (it reads the token table, which people's own sessions cannot).
 */
export interface ActingAs {
  userId: string;
  tokenId: string;
  scopes: McpScope[];
  /** Reads and writes as this one person: the database applies that person's row rules. */
  client: SupabaseClient<Database>;
}

export async function actAsTokenOwner(serviceClient: SupabaseClient, rawToken: string, requiredScope?: McpScope): Promise<ActingAs | null> {
  const verified = await verifyAccessToken(serviceClient, rawToken, requiredScope);
  if (!verified) return null;
  if (!(await isUserActive(serviceClient, verified.userId))) return null;
  let jwt: string;
  try {
    jwt = await mintSessionJwt(verified.userId);
  } catch {
    return null; // no signing secret, or a failed signer: never half-works, never says why
  }
  return { userId: verified.userId, tokenId: verified.tokenId, scopes: verified.scopes, client: buildUserScopedClient(jwt) };
}
