// A podcast part as text: what is saved, and what is taken from the AI's answer. Pure.
import { z } from "zod";
import { cutWhole, storable } from "@/lib/self-mastery/storable-text";

export type Speaker = "a" | "b";
export interface Line {
  speaker: Speaker;
  text: string;
}

/** The two invented hosts. */
export const HOSTS: Record<Speaker, string> = { a: "Alex", b: "Sam" };

/** The length the AI is asked for, in words. What the page says a part lasts comes from these. */
export const ASKED_WORDS = [500, 800] as const;
export const WORDS_A_MINUTE = 150;

export const MIN_LINES = 6;
export const MIN_WORDS = 150;
export const MAX_WORDS = 1000;
export const MAX_LINE_CHARS = 600;
export const MAX_SCRIPT_CHARS = 7800;
export const MAX_TITLE_CHARS = 150;

export const wordCount = (lines: readonly Line[]) => lines.reduce((n, l) => n + l.text.split(/\s+/).filter(Boolean).length, 0);

/** About how long it takes to hear, at an ordinary speaking pace. */
export const minutes = (lines: readonly Line[], rate = 1) => Math.max(1, Math.round(wordCount(lines) / (WORDS_A_MINUTE * rate)));

export const USUAL_LENGTH = `usually lasts about ${ASKED_WORDS.map((w) => Math.round(w / WORDS_A_MINUTE)).join(" to ")} minutes`;

export const toScript = (lines: readonly Line[]) => lines.map((l) => `${l.speaker.toUpperCase()}: ${l.text}`).join("\n");

export function fromScript(script: string): Line[] {
  return script.split("\n").flatMap((row) => {
    const found = /^([AB]): (.+)$/.exec(row);
    return found ? [{ speaker: found[1]!.toLowerCase() as Speaker, text: found[2]! }] : [];
  });
}

const Answer = z.object({ title: z.string().optional(), lines: z.array(z.object({ speaker: z.string(), text: z.string() })) });
const oneLine = (text: string) => storable(text).replace(/\s+/g, " ").trim();
function speakerOf(name: string): Speaker | null {
  const n = name.trim().toLowerCase();
  if (n === "a" || n === HOSTS.a.toLowerCase()) return "a";
  if (n === "b" || n === HOSTS.b.toLowerCase()) return "b";
  return null;
}

/**
 * The episode in the AI's answer, or null when there is no conversation worth hearing (unreadable, too short, or one person talking). Lines of anyone else are
 * left out. A long one keeps its first whole lines up to the limits.
 */
export function readEpisode(content: string, fallbackTitle: string): { title: string; lines: Line[] } | null {
  const text = content.trim().replace(/^```(?:json)?\s*/, "").replace(/\s*```$/, "");
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return null;
  }
  const parsed = Answer.safeParse(json);
  if (!parsed.success) return null;

  const lines: Line[] = [];
  let words = 0;
  let chars = 0;
  for (const raw of parsed.data.lines) {
    const speaker = speakerOf(raw.speaker);
    const said = cutWhole(oneLine(raw.text), MAX_LINE_CHARS).trim();
    if (!speaker || !said) continue;
    const line = { speaker, text: said };
    words += wordCount([line]);
    chars += said.length + 4; // "A: " and the line break
    if (words > MAX_WORDS || chars > MAX_SCRIPT_CHARS) break;
    lines.push(line);
  }
  if (lines.length < MIN_LINES || wordCount(lines) < MIN_WORDS) return null;
  if (!lines.some((l) => l.speaker === "a") || !lines.some((l) => l.speaker === "b")) return null;
  const title = cutWhole(oneLine(parsed.data.title ?? "") || oneLine(fallbackTitle) || "An episode", MAX_TITLE_CHARS).trim();
  return { title, lines };
}
