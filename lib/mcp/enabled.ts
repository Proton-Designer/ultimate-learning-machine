import "server-only";
import { serviceRoleConfigured } from "@/lib/supabase/service-role";
import { publicOrigin } from "./public-origin";

/**
 * The connector is OFF unless it was switched on AND every setting it needs is present. Checked first by every connector route,
 * which then answers a plain "not found" and reads nothing else (no body, no database, no cookie).
 *
 *  - ULM_CONNECTOR_ENABLED: must be exactly "true". The deliberate switch: having the keys is not enough.
 *  - SUPABASE_LEGACY_JWT_SECRET: signs the short per-request session (lib/mcp/session.ts). Whoever holds it can act as any person,
 *    so it is only ever read there.
 *  - the server key and the project address (serviceRoleConfigured): the token, client and code tables are used only by the server.
 *  - NEXT_PUBLIC_SUPABASE_ANON_KEY: the signed session is sent to the database with it.
 *  - API_KEY_ENCRYPTION_SECRET: keys the hash of a registering address (oauth.ts), so the stored value cannot be reversed.
 *  - ULM_PUBLIC_URL: the app's own https address (public-origin.ts). A wrong address counts as missing.
 *
 * Names only, never values. An empty or whitespace-only value is "not present".
 */
export const CONNECTOR_SETTINGS = [
  "ULM_CONNECTOR_ENABLED",
  "SUPABASE_LEGACY_JWT_SECRET",
  "ULM_PUBLIC_URL",
  "NEXT_PUBLIC_SUPABASE_ANON_KEY",
  "API_KEY_ENCRYPTION_SECRET",
] as const;

export function connectorEnabled(env: Record<string, string | undefined> = process.env): boolean {
  if ((env.ULM_CONNECTOR_ENABLED ?? "").trim() !== "true") return false;
  if (!serviceRoleConfigured(env)) return false;
  if (!CONNECTOR_SETTINGS.every((name) => (env[name] ?? "").trim().length > 0)) return false;
  return publicOrigin(env) !== null;
}

export function connectorOffResponse(): Response {
  return new Response(JSON.stringify({ error: "not_found" }), { status: 404, headers: { "content-type": "application/json", "cache-control": "no-store" } });
}
