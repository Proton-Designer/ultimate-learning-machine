/**
 * The keys web push needs, read from settings NAMES only (never written in code):
 *   NEXT_PUBLIC_VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (a mailto: or https: address that identifies this app to the push services).
 * All three must be present and look right, otherwise push is "not set up": nothing is sent and Settings says so.
 */
export interface VapidConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

const BASE64URL = /^[A-Za-z0-9_-]{20,200}$/;

export function getVapidConfig(env: Record<string, string | undefined> = process.env): VapidConfig | null {
  const publicKey = (env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? "").trim();
  const privateKey = (env.VAPID_PRIVATE_KEY ?? "").trim();
  const subject = (env.VAPID_SUBJECT ?? "").trim();
  if (!BASE64URL.test(publicKey) || !BASE64URL.test(privateKey)) return null;
  if (!/^mailto:[^\s@]+@[^\s@]+$/.test(subject) && !/^https:\/\/[^\s]+$/.test(subject)) return null;
  return { publicKey, privateKey, subject };
}

export function isPushConfigured(env: Record<string, string | undefined> = process.env): boolean {
  return getVapidConfig(env) !== null;
}
