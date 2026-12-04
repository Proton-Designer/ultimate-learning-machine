import "server-only";
import type { FetchOptions } from "@/lib/reader/import/url";

/**
 * One link, read once by ULM's server (card F19). The rules of that request are decided here: https only, never a private or local address (checked inside the
 * connection's own address lookup, for the first address and every redirect: lib/reader/import/url.ts), at most 3 redirects, 10 seconds, 5 MB, a web page or
 * plain text only. Nothing of the person is sent along: no cookie, no sign-in.
 */
export const LINK_TIMEOUT_MS = 10_000;
export const LINK_MAX_BYTES = 5 * 1024 * 1024;

export const kindOf = (contentType: string) => contentType.split(";")[0]!.trim().toLowerCase();
export const isPage = (contentType: string) => ["text/html", "text/plain"].includes(kindOf(contentType));

export const PAGE_FETCH: FetchOptions = {
  isUrlAllowed: (url) => url.protocol === "https:",
  isTypeAllowed: isPage,
  accept: "text/html,text/plain;q=0.9",
  timeoutMs: LINK_TIMEOUT_MS,
  maxBytes: LINK_MAX_BYTES,
};
