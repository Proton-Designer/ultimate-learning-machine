import "server-only";
import { decodeText } from "@/lib/file-reading/text";
import { extractArticle } from "@/lib/file-reading/html";
import { ReaderImportError } from "@/lib/file-reading/errors";
import { fetchUrl, parseImportUrl, type FetchOptions } from "@/lib/reader/import/url";
import { cutWhole, storable } from "@/lib/self-mastery/storable-text";
import { LINK_MAX_CHARS, MIN_SOURCE_CHARS, NO_CAPTIONS_MESSAGE, type LinkText } from "./rules";
import { captionTrack, isCaptionAddress, isYouTube, transcriptFrom, videoIdOf, videoTitle } from "./youtube";

/**
 * One link, read once by ULM's server (card F19). The rules of that request are decided here: https only, never a private or local address (checked inside the
 * connection's own address lookup, for the first address and every redirect: lib/reader/import/url.ts), at most 3 redirects, 10 seconds, 5 MB, a web page or
 * plain text only. Nothing of the person is sent along: no cookie, no sign-in.
 */
export const LINK_TIMEOUT_MS = 10_000;
export const LINK_MAX_BYTES = 5 * 1024 * 1024;

const kindOf = (contentType: string) => contentType.split(";")[0]!.trim().toLowerCase();
const isPage = (contentType: string) => ["text/html", "text/plain"].includes(kindOf(contentType));

export const PAGE_FETCH: FetchOptions = {
  isUrlAllowed: (url) => url.protocol === "https:",
  isTypeAllowed: isPage,
  accept: "text/html,text/plain;q=0.9",
  timeoutMs: LINK_TIMEOUT_MS,
  maxBytes: LINK_MAX_BYTES,
};

/** YouTube's caption file is neither of those two types; it is accepted only from YouTube's own caption address (also after a redirect). */
export const CAPTION_FETCH: FetchOptions = {
  ...PAGE_FETCH,
  isUrlAllowed: isCaptionAddress,
  isTypeAllowed: (contentType) => isPage(contentType) || ["text/xml", "application/xml"].includes(kindOf(contentType)),
  accept: "text/xml,text/plain;q=0.9",
};

type Fetch = typeof fetchUrl;
const refused = (message: string): LinkText => ({ ok: false, message });

async function captions(id: string, fetch: Fetch): Promise<LinkText> {
  try {
    const page = decodeText((await fetch(`https://www.youtube.com/watch?v=${id}`, PAGE_FETCH)).bytes);
    const track = captionTrack(page);
    if (!track) return refused(NO_CAPTIONS_MESSAGE);
    const text = transcriptFrom(decodeText((await fetch(track, CAPTION_FETCH)).bytes));
    if (!text || text.length < MIN_SOURCE_CHARS) return refused(NO_CAPTIONS_MESSAGE);
    return { ok: true, kind: "captions", title: cutWhole(storable(videoTitle(page) ?? "YouTube video"), 300), author: null, text: storable(text) };
  } catch {
    return refused(NO_CAPTIONS_MESSAGE);
  }
}

function problem(err: unknown): string {
  if (!(err instanceof ReaderImportError)) return "Couldn't read that link.";
  if (err.code === "too_large") return "That page is too large (limit 5 MB).";
  if (err.code === "not_article" || err.code === "empty" || err.code === "parse_failed") return "Couldn't find readable text at that link. Copy the text and paste it instead.";
  return err.message;
}

export async function textFromLink(raw: unknown, fetch: Fetch = fetchUrl): Promise<LinkText> {
  if (typeof raw !== "string" || !raw.trim() || raw.length > LINK_MAX_CHARS) return refused("That doesn't look like a valid link.");
  try {
    const url = parseImportUrl(raw);
    if (url.protocol !== "https:") return refused("Only https links can be used here.");
    if (isYouTube(url)) {
      const id = videoIdOf(url);
      return id ? await captions(id, fetch) : refused("That YouTube link isn't a link to one video.");
    }
    const got = await fetch(url.toString(), PAGE_FETCH);
    const host = new URL(got.finalUrl).hostname;
    let title = host;
    let author: string | null = null;
    let text: string;
    if (kindOf(got.contentType) === "text/plain") text = decodeText(got.bytes).trim();
    else {
      const article = extractArticle(decodeText(got.bytes), got.finalUrl);
      title = article.title ?? host;
      author = article.author;
      text = article.blocks.map((b) => b.text).join("\n\n");
    }
    if (text.length < MIN_SOURCE_CHARS) return refused("Couldn't find enough readable text at that link. Copy the text and paste it instead.");
    return { ok: true, kind: "article", title: cutWhole(storable(title), 300), author: author ? cutWhole(storable(author), 300) : null, text: storable(text) };
  } catch (err) {
    return refused(problem(err));
  }
}
