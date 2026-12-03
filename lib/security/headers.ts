/**
 * Safety headers sent with every response (next.config.ts applies them to every path).
 *
 *  - X-Frame-Options + frame-ancestors: no other site may show this app inside a frame (clickjacking).
 *  - X-Content-Type-Options: the browser must not guess a file's type.
 *  - Referrer-Policy: other sites get only the origin, and only over https.
 *  - Permissions-Policy: the camera and location are off. The microphone is allowed to the app's own pages only (the "Speak" button, which uses the
 *    browser's speech recognition on a press); a page framed from elsewhere cannot use it.
 *  - Content-Security-Policy: ONLY the three directives that cannot break the app (no framing, no <base> tricks, no plug-in objects).
 *    There is deliberately NO script-src / default-src: a policy that restricts scripts needs a fresh nonce on every request, and
 *    nothing has shown in a real browser that this app still works with one. So this is NOT a full policy and does not stop injected
 *    scripts. See docs/SETUP.md.
 *  - Strict-Transport-Security is left to the hosting service (it only means something over https, and a wrong value is hard to undo).
 */
export const CONTENT_SECURITY_POLICY = "frame-ancestors 'none'; base-uri 'self'; object-src 'none'";

export interface HeaderPair {
  key: string;
  value: string;
}

export const SECURITY_HEADERS: readonly HeaderPair[] = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=()" },
  { key: "Content-Security-Policy", value: CONTENT_SECURITY_POLICY },
];

/** Every path, including the API and the health address. */
export const SECURITY_HEADERS_SOURCE = "/:path*";
