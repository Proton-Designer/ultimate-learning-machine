import { LINK_MAX_CHARS } from "./rules";
import { isYouTube } from "./youtube";

/**
 * Where an added text came from, so the library can say it. A text, a link and a podcast transcript are all stored as a .txt file; the difference is kept
 * in books.reader_source / reader_source_url with values the database already allows (no database file). A podcast keeps only this mark: a show's feed
 * address can hold a private token, and it is not the episode's page anyway.
 */
export interface TextOrigin {
  from: "paste" | "article" | "captions" | "podcast";
  /** The link that was read, for an article or a YouTube video. */
  link?: string;
}

export const PODCAST_MARK = "podcast:";

/** The columns for a new book made from such a text; null (it stays a "Text file") for anything that isn't one of these. What the browser sent is not trusted. */
export function originColumns(origin: unknown): { reader_source: "paste" } | { reader_source: "url"; reader_source_url: string } | null {
  const o = origin as Partial<TextOrigin> | null | undefined;
  if (o?.from === "paste") return { reader_source: "paste" };
  if (o?.from === "podcast") return { reader_source: "url", reader_source_url: PODCAST_MARK };
  if ((o?.from !== "article" && o?.from !== "captions") || typeof o.link !== "string" || o.link.length > LINK_MAX_CHARS) return null;
  try {
    const url = new URL(o.link.trim());
    if (url.protocol !== "https:") return null;
    url.username = "";
    url.password = "";
    return { reader_source: "url", reader_source_url: url.toString() };
  } catch {
    return null;
  }
}

/** What a book with reader_source "url" is called. */
export function linkLabel(sourceUrl: string | null | undefined): "Podcast" | "YouTube" | "Web page" {
  if (sourceUrl === PODCAST_MARK) return "Podcast";
  try {
    return isYouTube(new URL(sourceUrl ?? "")) ? "YouTube" : "Web page";
  } catch {
    return "Web page";
  }
}
