/**
 * Small HTTP safety helpers shared by the connector's sign-in routes.
 *
 *  - `NO_STORE`: answers that carry (or may carry) a token, a code or a consent decision must never be cached by a browser or a proxy.
 *  - `readLimitedText`: read a request body ONLY up to a size limit, BEFORE parsing it. A declared length over the limit is refused
 *    without reading; an undeclared or lying length is cut off while reading, so a huge body never sits in memory.
 */
export const NO_STORE: Readonly<Record<string, string>> = { "cache-control": "no-store", pragma: "no-cache" };

/** Limits in bytes, one per route (a form of a few fields; a registration of up to 10 addresses). */
export const BODY_LIMIT_REGISTER = 16 * 1024;
export const BODY_LIMIT_TOKEN = 8 * 1024;
export const BODY_LIMIT_AUTHORIZE = 16 * 1024;
/** One call to /api/mcp (a JSON-RPC message with the tool's arguments): generous for a note, far below anything that hurts. */
export const BODY_LIMIT_MCP = 256 * 1024;

export async function readLimitedText(request: Request, maxBytes: number): Promise<string | null> {
  const declared = request.headers.get("content-length");
  if (declared !== null) {
    const n = Number(declared);
    if (!Number.isFinite(n) || n < 0 || n > maxBytes) return null;
  }
  if (!request.body) return "";
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

/** A JSON answer that must not be cached. */
export function noStoreJson(body: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return new Response(JSON.stringify(body), { status: init.status ?? 200, headers: { "content-type": "application/json", ...NO_STORE, ...init.headers } });
}
