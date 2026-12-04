/** Reading what YouTube's own public video page says about its captions (card F19). Nothing here fetches. */

export function videoIdOf(url: URL): string | null {
  const host = url.hostname.toLowerCase().replace(/^(www|m|music)\./, "");
  const parts = url.pathname.split("/").filter(Boolean);
  let id: string | null | undefined = null;
  if (host === "youtu.be") id = parts[0];
  else if (host === "youtube.com") id = parts[0] === "watch" ? url.searchParams.get("v") : parts[0] === "shorts" || parts[0] === "live" || parts[0] === "embed" ? parts[1] : null;
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

export const isYouTube = (url: URL) => /(^|\.)(youtube\.com|youtu\.be)$/i.test(url.hostname);

interface Track {
  baseUrl: string;
  languageCode?: string;
  kind?: string;
}

/** The JSON array that follows `"captionTracks":` in the page. */
function tracksIn(page: string): Track[] {
  const key = page.indexOf('"captionTracks":');
  if (key < 0) return [];
  const start = page.indexOf("[", key);
  let depth = 0;
  let quoted = false;
  for (let i = start; start >= 0 && i < page.length; i++) {
    const c = page[i];
    if (quoted) {
      if (c === "\\") i++;
      else if (c === '"') quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === "[" || c === "{") depth++;
    else if (c === "]" || c === "}") {
      depth--;
      if (depth === 0) {
        try {
          const list: unknown = JSON.parse(page.slice(start, i + 1));
          return Array.isArray(list) ? list.filter((t): t is Track => typeof (t as Track)?.baseUrl === "string") : [];
        } catch {
          return [];
        }
      }
    }
  }
  return [];
}

/** The caption file's address is taken from the page only when it is YouTube's own caption address, over https. */
export function isCaptionAddress(url: URL): boolean {
  return url.protocol === "https:" && url.hostname === "www.youtube.com" && url.pathname === "/api/timedtext" && url.port === "";
}

/** English written by a person first, then English made by YouTube, then whatever a person wrote, then the first. */
export function captionTrack(page: string): string | null {
  const tracks = tracksIn(page);
  const english = (t: Track) => (t.languageCode ?? "").toLowerCase().startsWith("en");
  const chosen = tracks.find((t) => english(t) && t.kind !== "asr") ?? tracks.find(english) ?? tracks.find((t) => t.kind !== "asr") ?? tracks[0];
  if (!chosen) return null;
  try {
    const url = new URL(chosen.baseUrl, "https://www.youtube.com");
    return isCaptionAddress(url) ? url.toString() : null;
  } catch {
    return null;
  }
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export const decodeOnce = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, code: string) => {
    if (code[0] !== "#") return NAMED[code.toLowerCase()] ?? all;
    const n = code[1] === "x" || code[1] === "X" ? parseInt(code.slice(2), 16) : Number(code.slice(1));
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : all;
  });

export function clock(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const [h, m, sec] = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), String(s % 60).padStart(2, "0")];
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

const PARAGRAPH_SECONDS = 60;

/** The caption file as paragraphs of about a minute, each beginning with its time. Null: nothing said in it. */
export function transcriptFrom(xml: string): string | null {
  const cues: { at: number; words: string }[] = [];
  for (const m of xml.matchAll(/<(text|p)\b([^>]*)>([\s\S]*?)<\/\1>/g)) {
    const old = m[1] === "text";
    const when = new RegExp(old ? '\\bstart="([\\d.]+)"' : '\\bt="(\\d+)"').exec(m[2]!);
    if (!when) continue;
    // the words are escaped twice in the older shape; tags inside a cue only mark single words
    const words = decodeOnce(decodeOnce(m[3]!.replace(/<[^>]*>/g, ""))).replace(/\s+/g, " ").trim();
    if (words) cues.push({ at: Number(when[1]) / (old ? 1 : 1000), words });
  }
  if (cues.length === 0) return null;
  const paragraphs: { at: number; words: string[] }[] = [];
  for (const cue of cues) {
    const last = paragraphs.at(-1);
    if (!last || cue.at - last.at >= PARAGRAPH_SECONDS) paragraphs.push({ at: cue.at, words: [cue.words] });
    else last.words.push(cue.words);
  }
  return paragraphs.map((p) => `[${clock(p.at)}] ${p.words.join(" ")}`).join("\n\n");
}

export function videoTitle(page: string): string | null {
  const m = /<title>([\s\S]*?)<\/title>/i.exec(page);
  const title = m ? decodeOnce(m[1]!).replace(/\s*-\s*YouTube\s*$/, "").trim() : "";
  return title && title !== "YouTube" ? title : null;
}
