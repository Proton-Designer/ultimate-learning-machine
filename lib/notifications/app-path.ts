/**
 * The one rule for "this link stays inside the app", used before a notification is sent (send-push.ts) and written the same way in the
 * service worker (public/sw.js, which cannot import this file; lib/pwa/__tests__/sw.test.ts runs both against the same table of links).
 *
 * A link is an app path only when it:
 *   - starts with exactly one "/" (not "//"),
 *   - has no backslash and no control character (a browser reads "\" as "/" and drops tabs and line breaks, so "/\evil.example" and
 *     "/<tab>/evil.example" both turn into "//evil.example", a different site),
 *   - and, resolved against the app's own origin, stays on that origin.
 */
const ORIGIN = "https://app.invalid";
const MAX_LENGTH = 2000;

export function isAppPath(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > MAX_LENGTH) return false;
  if (!value.startsWith("/") || value.startsWith("//")) return false;
  if (/[\\\u0000-\u001f\u007f]/.test(value)) return false;
  try {
    return new URL(value, ORIGIN).origin === ORIGIN;
  } catch {
    return false;
  }
}
