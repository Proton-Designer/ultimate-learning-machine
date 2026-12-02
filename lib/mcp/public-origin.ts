/**
 * The address the app is reached at, as the connector tells outside AI apps ("sign in here"), and the only address the consent
 * screen accepts a click from.
 *
 * ONE FIXED SETTING, never the request: `ULM_PUBLIC_URL`. Forwarding headers (Host, X-Forwarded-Host, X-Forwarded-Proto) and the
 * request's own address are NOT trusted for the issuer, the endpoints, the resource or the same-origin check: whoever can send a
 * request can set them. If the setting is missing or wrong, this returns null and the connector is off (enabled.ts).
 *
 * Accepted: an `https://` address with a host name, no user:password, no path (only "/"), no query, no fragment. `http://` is accepted
 * only for loopback (127.0.0.1, [::1], localhost) and only outside production. Pure: reads only the environment it is given.
 */
const LOOPBACK_HOSTS = new Set(["127.0.0.1", "[::1]", "::1", "localhost"]);

export function publicOrigin(env: Record<string, string | undefined> = process.env): string | null {
  const raw = (env.ULM_PUBLIC_URL ?? "").trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.username || url.password || url.search || url.hash) return null;
  if (url.pathname !== "/" || raw.replace(/\/+$/, "").includes("/", raw.indexOf("//") + 2)) return null;
  if (!url.hostname) return null;
  if (url.protocol === "https:") return url.origin;
  if (url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname) && env.NODE_ENV !== "production") return url.origin;
  return null;
}
