import "server-only";
import { extractArticle } from "@/lib/file-reading/html";
import { decodeText } from "@/lib/file-reading/text";
import { ReaderImportError } from "@/lib/file-reading/errors";
import { fetchUrl, parseImportUrl, type FetchOptions } from "@/lib/reader/import/url";
import { cutWhole, storable } from "@/lib/self-mastery/storable-text";
import { PAGE_FETCH, kindOf } from "./fetch-rules";
import { fromJson, fromTimedLines, isTimed, parseFeed, transcriptTypeOf, type Feed, type TranscriptType } from "./podcast";
import { LINK_MAX_CHARS, MIN_SOURCE_CHARS, NO_TRANSCRIPT_MESSAGE, SHORT_TRANSCRIPT_MESSAGE, type LinkText } from "./rules";
import { markTranscriptTimes } from "./timestamps";

/**
 * A podcast's feed and one transcript it publishes, each read once on a press. The same rules as for a link (fetch-rules.ts: https only, never a private or local
 * address, 3 redirects, 10 seconds, 5 MB, nothing of the person sent along), with only the types allowed that each of the two may have. No audio is read.
 */
export const FEED_FETCH: FetchOptions = {
  ...PAGE_FETCH,
  isTypeAllowed: (t) => ["application/rss+xml", "application/xml", "text/xml"].includes(kindOf(t)),
  accept: "application/rss+xml,application/xml;q=0.9,text/xml;q=0.9",
};
export const TRANSCRIPT_FETCH: FetchOptions = {
  ...PAGE_FETCH,
  isTypeAllowed: (t) => transcriptTypeOf(t) !== null,
  accept: "text/vtt,application/x-subrip,application/srt,application/json;q=0.9,text/html;q=0.8,text/plain;q=0.7",
};

export type FeedResult = { ok: true; feed: Feed } | { ok: false; message: string };
type Fetch = typeof fetchUrl;

/** The address as it may be asked for, or null: not an https address. */
function httpsLink(raw: unknown): string | null {
  if (typeof raw !== "string" || !raw.trim() || raw.length > LINK_MAX_CHARS) return null;
  try {
    const url = parseImportUrl(raw);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}
const NOT_A_FEED = "That isn't a podcast feed. A feed link (RSS) often ends in .rss or .xml, or has \"feed\" in it; the show's website usually has it.";
const BAD_LINK = "That doesn't look like a valid https link.";

export async function feedFromLink(raw: unknown, fetch: Fetch = fetchUrl): Promise<FeedResult> {
  const link = httpsLink(raw);
  if (!link) return { ok: false, message: BAD_LINK };
  try {
    const feed = parseFeed(decodeText((await fetch(link, FEED_FETCH)).bytes));
    return feed ? { ok: true, feed } : { ok: false, message: NOT_A_FEED };
  } catch (err) {
    if (!(err instanceof ReaderImportError)) return { ok: false, message: "Couldn't read that feed." };
    if (err.code === "unsupported_type") return { ok: false, message: NOT_A_FEED };
    if (err.code === "too_large") return { ok: false, message: "That feed is too large (limit 5 MB). Paste the episode's transcript instead." };
    return { ok: false, message: err.message };
  }
}

/** What the screen asks for: an episode from a feed it was shown. It is only an address, so it meets every rule again. */
export async function transcriptFromLink(raw: unknown, title: unknown, show: unknown, fetch: Fetch = fetchUrl): Promise<LinkText> {
  const link = httpsLink(raw);
  if (!link) return { ok: false, message: BAD_LINK };
  try {
    const got = await fetch(link, TRANSCRIPT_FETCH);
    const text = wordsOf(transcriptTypeOf(got.contentType)!, decodeText(got.bytes), got.finalUrl);
    if (!text?.trim()) return { ok: false, message: NO_TRANSCRIPT_MESSAGE };
    if (text.length < MIN_SOURCE_CHARS) return { ok: false, message: SHORT_TRANSCRIPT_MESSAGE };
    const name = (value: unknown) => (typeof value === "string" ? cutWhole(storable(value.trim()), 300) : "");
    return { ok: true, kind: "podcast", title: name(title) || "Podcast episode", author: name(show) || null, text: storable(text) };
  } catch (err) {
    if (err instanceof ReaderImportError && err.code === "too_large") return { ok: false, message: "That transcript is too large (limit 5 MB)." };
    return { ok: false, message: NO_TRANSCRIPT_MESSAGE };
  }
}

/**
 * Some hosts send a captions file under the plain-text type. It is read as one only when it looks like one from its start and hardly a word stands outside its
 * time lines; any other plain text is kept whole, time lines and all.
 */
function wordsOf(type: TranscriptType, body: string, address: string): string | null {
  if (type === "json") return fromJson(body);
  if (type === "html") return extractArticle(body, address).blocks.map((b) => b.text).join("\n\n");
  if (type === "text" && !isTimed(body)) return markTranscriptTimes(body.trim());
  return fromTimedLines(body);
}
