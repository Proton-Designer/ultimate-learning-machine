import { cutWhole, storable } from "@/lib/self-mastery/storable-text";

/**
 * "What I want to learn": a person's notes about a book, cut into numbered lines so that every one can be accounted for. The AI says which lines each
 * lesson came from; a line it doesn't name goes back to the person instead of being lost. Pure: the screen and the server both use it.
 */

/** The longest notes (the database file 20261222000100 keeps the same limit). */
export const NOTES_MAX_CHARS = 20_000;
/** A longer line (a voice note is often one) is cut at a sentence end, or between words. */
export const LINE_MAX_CHARS = 400;
/** One request to the AI holds this much: its answer (a whole lesson per point) has to arrive within the page's 60 s. */
export const PART_LINES = 8;
export const PART_CHARS = 1_200;

/** Begins the quote of a lesson made from notes, so that no screen shows the person's words as the book's. */
export const NOTES_MARK = "From my notes: ";

/** The person's own words when a lesson's quote is theirs; null when the quote is the book's. */
export const quoteFromNotes = (quote: string): string | null => (quote.startsWith(NOTES_MARK) ? quote.slice(NOTES_MARK.length) : null);

const BULLET = /^(?:[-*•–·▪◦]+|\d{1,3}[.)]|\[[ xX]?\])\s+/;

function unbulleted(line: string): string {
  let text = line.replace(/\s+/g, " ").trim();
  while (BULLET.test(text)) text = text.replace(BULLET, "");
  return text;
}

/** A long line in pieces of at most LINE_MAX_CHARS: whole sentences while they fit, otherwise whole words, otherwise characters. */
function pieces(line: string): string[] {
  if (line.length <= LINE_MAX_CHARS) return [line];
  const out: string[] = [];
  let rest = line;
  while (rest.length > LINE_MAX_CHARS) {
    const head = cutWhole(rest, LINE_MAX_CHARS);
    const sentence = Math.max(head.lastIndexOf(". "), head.lastIndexOf("! "), head.lastIndexOf("? "));
    const at = sentence > 0 ? sentence + 1 : head.lastIndexOf(" ") > 0 ? head.lastIndexOf(" ") : head.length;
    out.push(rest.slice(0, at).trim());
    rest = rest.slice(at).trim();
  }
  if (rest) out.push(rest);
  return out;
}

/** The notes as lines: no bullets, no empty ones. */
export function linesOf(notes: string): string[] {
  return storable(notes)
    .split(/\r?\n/)
    .map(unbulleted)
    .filter((line) => /[\p{L}\p{N}]/u.test(line))
    .flatMap(pieces);
}

/** The lines in groups, each small enough for one request. */
export function partsOf(notes: string): string[][] {
  const parts: string[][] = [];
  let size = 0;
  for (const line of linesOf(notes)) {
    const last = parts.at(-1);
    if (last && last.length < PART_LINES && size + line.length <= PART_CHARS) {
      last.push(line);
      size += line.length;
    } else {
      parts.push([line]);
      size = line.length;
    }
  }
  return parts;
}

export interface NoteLesson {
  id: string;
  title: string;
}
export type FoldResult =
  /** `left`: lines that are in no lesson (a heading, or a point that couldn't be read or saved). */
  | { status: "done"; added: NoteLesson[]; joined: NoteLesson[]; already: NoteLesson[]; left: string[] }
  | { status: "no_key" | "gone" }
  | { status: "limit" | "failed"; message: string };
