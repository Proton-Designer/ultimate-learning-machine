import net from "node:net";

/** The most characters a push address may have (real ones from the big push services are a few hundred). */
export const MAX_ENDPOINT_LENGTH = 2048;
const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/;
/** Real keys: p256dh is a 65-byte point (87 characters), auth is 16 bytes (22 characters). The limits leave room but stop anything big. */
const P256DH_LENGTH = { min: 60, max: 128 };
const AUTH_LENGTH = { min: 16, max: 64 };
/** One person's devices: more than this is refused so the table stays small. */
export const MAX_SUBSCRIPTIONS_PER_PERSON = 10;

export interface PushSubscriptionInput {
  endpoint: string;
  p256dh: string;
  auth: string;
}

/**
 * The address a push is sent to must be a real https address of a push service: https only, no username or password, the normal port,
 * and a NAME with a dot in it, never a number (an IP address, private or not), never "localhost" or a local/internal name. The same
 * private-address rule the web-link import uses (isBlockedAddress) is applied again when the name is looked up at send time (send-push.ts).
 */
export function isAllowedPushEndpoint(raw: unknown): boolean {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_ENDPOINT_LENGTH) return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "https:") return false;
  if (u.username || u.password) return false;
  if (u.port !== "") return false;
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (net.isIP(host)) return false; // a number is never a push service, and a private one must never be reached
  if (!host.includes(".")) return false;
  if (host === "localhost" || /\.(localhost|local|internal|test|invalid|example|lan|home|corp)$/.test(host)) return false;
  return true;
}

export type SubscriptionCheck = { ok: true; subscription: PushSubscriptionInput } | { ok: false; message: string };

/** Takes whatever the browser sent (unknown) and returns only a checked, size-limited subscription. Extra fields are dropped. */
export function checkPushSubscription(input: unknown): SubscriptionCheck {
  const bad = (message: string): SubscriptionCheck => ({ ok: false, message });
  if (typeof input !== "object" || input === null || Array.isArray(input)) return bad("That isn't a valid notification subscription.");
  const o = input as { endpoint?: unknown; keys?: unknown };
  if (!isAllowedPushEndpoint(o.endpoint)) return bad("That notification address isn't allowed.");
  const keys = o.keys;
  if (typeof keys !== "object" || keys === null || Array.isArray(keys)) return bad("That isn't a valid notification subscription.");
  const { p256dh, auth } = keys as { p256dh?: unknown; auth?: unknown };
  if (typeof p256dh !== "string" || !BASE64URL.test(p256dh) || p256dh.length < P256DH_LENGTH.min || p256dh.length > P256DH_LENGTH.max) return bad("That isn't a valid notification subscription.");
  if (typeof auth !== "string" || !BASE64URL.test(auth) || auth.length < AUTH_LENGTH.min || auth.length > AUTH_LENGTH.max) return bad("That isn't a valid notification subscription.");
  return { ok: true, subscription: { endpoint: o.endpoint as string, p256dh, auth } };
}
