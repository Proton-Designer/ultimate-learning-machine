/** Reading a podcast's feed (RSS) and the transcripts it publishes (list row 5). Nothing here fetches; every scan is linear in the text. */
import { clock, decodeOnce } from "./youtube";

export type TranscriptType = "vtt" | "srt" | "json" | "text" | "html";
export interface Episode {
  title: string;
  date: string | null;
  transcript: { url: string; type: TranscriptType };
}
export interface Feed {
  title: string;
  /** The newest episodes that publish a transcript ULM can read, in the feed's own order. */
  episodes: Episode[];
  /** All episodes in the feed, with or without one. */
  total: number;
  /** Those with one, also beyond the ones listed. */
  withTranscript: number;
}

export const EPISODES_SHOWN = 100;
const TITLE_MAX = 300;
const ATTRS = 4000;

/** Best first: the ones with times, then plain words. */
const ORDER: TranscriptType[] = ["vtt", "srt", "json", "html", "text"];
const TYPES: Record<string, TranscriptType> = {
  "text/vtt": "vtt",
  "application/x-subrip": "srt",
  "application/srt": "srt",
  "text/srt": "srt",
  "application/json": "json",
  "text/html": "html",
  "text/plain": "text",
};
export const transcriptTypeOf = (mime: string): TranscriptType | null => TYPES[mime.split(";")[0]!.trim().toLowerCase()] ?? null;

const flat = (s: string) => s.replace(/\s+/g, " ").trim();

/** The words of the first <name> element of `xml`, CDATA or escaped, without tags. */
function element(xml: string, name: string): string | null {
  const open = new RegExp(`<${name}(?:\\s[^>]{0,500})?>`, "i").exec(xml);
  if (!open) return null;
  const from = open.index + open[0].length;
  const length = xml.slice(from).search(new RegExp(`</${name}>`, "i"));
  if (length < 0) return null;
  const raw = xml.slice(from, from + length).trim();
  const inner = raw.startsWith("<![CDATA[") && raw.endsWith("]]>") ? raw.slice(9, -3) : decodeOnce(raw);
  return flat(decodeOnce(inner).replace(/<[^<>]{0,500}>/g, " ")) || null;
}

const attribute = (attrs: string, name: string) => {
  const m = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(attrs);
  return m ? decodeOnce(m[1] ?? m[2] ?? "").trim() : null;
};

function transcriptIn(item: string): Episode["transcript"] | null {
  const found: Episode["transcript"][] = [];
  for (const part of item.split(/<podcast:transcript(?=[\s/>])/i).slice(1)) {
    const end = part.slice(0, ATTRS).indexOf(">");
    if (end < 0) continue;
    const attrs = part.slice(0, end);
    const type = transcriptTypeOf(attribute(attrs, "type") ?? "");
    const address = attribute(attrs, "url");
    if (!type || !address || address.length > 2000) continue;
    try {
      const url = new URL(address);
      if (url.protocol === "https:" && !url.username && !url.password) found.push({ url: url.toString(), type });
    } catch {
      // not an address: as if it weren't there
    }
  }
  return found.sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type))[0] ?? null;
}

/** Null: this isn't a podcast feed. */
export function parseFeed(xml: string): Feed | null {
  if (!/<rss[\s>]/i.test(xml.slice(0, 5000))) return null;
  const [head, ...rest] = xml.split(/<item(?=[\s>])/i);
  const items = rest.map((part) => {
    const end = part.search(/<\/item>/i);
    return end < 0 ? part : part.slice(0, end);
  });
  const all = items.flatMap((item): Episode[] => {
    const transcript = transcriptIn(item);
    if (!transcript) return [];
    const day = Date.parse(element(item, "pubDate") ?? "");
    return [{ title: (element(item, "title") ?? "Untitled episode").slice(0, TITLE_MAX), date: Number.isNaN(day) ? null : new Date(day).toISOString().slice(0, 10), transcript }];
  });
  return { title: (element(head ?? "", "title") ?? "Podcast").slice(0, TITLE_MAX), episodes: all.slice(0, EPISODES_SHOWN), total: items.length, withTranscript: all.length };
}

interface Cue {
  at: number;
  words: string;
}
const PARAGRAPH_SECONDS = 60;
function paragraphs(cues: Cue[]): string | null {
  const out: { at: number; words: string[] }[] = [];
  let before = "";
  for (const cue of cues) {
    const words = flat(cue.words);
    if (!words || words === before) continue; // a rolling caption says the same line twice
    before = words;
    const last = out.at(-1);
    if (!last || cue.at - last.at >= PARAGRAPH_SECONDS) out.push({ at: cue.at, words: [words] });
    else last.words.push(words);
  }
  return out.length ? out.map((p) => `[${clock(p.at)}] ${p.words.join(" ")}`).join("\n\n") : null;
}

/** "01:02:03.5" or "02:03,5" in seconds. */
const TIMED = /^\s*(?:(\d{1,3}):)?(\d{1,2}):(\d{2})[.,]\d{1,3}\s+-->/;

/** WebVTT and SubRip: both are a time line, then lines of words, then an empty line. */
export function fromTimedLines(text: string): string | null {
  const cues: Cue[] = [];
  let open: Cue | null = null;
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const m = TIMED.exec(line);
    if (m) {
      open = { at: Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]), words: "" };
      cues.push(open);
    } else if (!line.trim()) open = null;
    else if (open) open.words += ` ${decodeOnce(line.replace(/<[^<>]{0,300}>/g, ""))}`;
  }
  return paragraphs(cues);
}

const TIMED_AT_LEAST = 3;
/** Plain text that really is a captions file: several time lines, and at most 1 word in 50 (a heading, the cue numbers aside) outside them. */
export function isTimed(text: string): boolean {
  let [times, inside, outside] = [0, 0, 0];
  let open = false;
  for (const line of text.replace(/\r\n?/g, "\n").split("\n")) {
    const words = line.split(/\s+/).filter(Boolean).length;
    if (TIMED.test(line)) {
      times++;
      open = true;
    } else if (words === 0) open = false;
    else if (open) inside += words;
    else if (!/^(\d+|WEBVTT.*)$/.test(line.trim())) outside += words;
  }
  return times >= TIMED_AT_LEAST && outside * 50 <= inside;
}

/** The podcast namespace's own JSON: { segments: [{ startTime, body }] }. */
export function fromJson(text: string): string | null {
  try {
    const json: unknown = JSON.parse(text);
    const list = (json as { segments?: unknown } | null)?.segments;
    if (!Array.isArray(list)) return null;
    return paragraphs(list.flatMap((s: unknown): Cue[] => {
      const { startTime, body } = (s ?? {}) as { startTime?: unknown; body?: unknown };
      return typeof startTime === "number" && Number.isFinite(startTime) && typeof body === "string" ? [{ at: startTime, words: body }] : [];
    }));
  } catch {
    return null;
  }
}
