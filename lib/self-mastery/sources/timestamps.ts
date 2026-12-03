/**
 * Times in a transcript (card F19). A time counts only written in square brackets, [2:05] or [1:02:03], and only when the passage holds at least two of them
 * that never go backwards: ordinary text with a time of day in it is not a transcript.
 */
const BRACKETED = /\[((?:\d{1,2}:)?[0-5]?\d:[0-5]\d)\]/g;
const LINE_TIME = /^[ \t]*[[(]?((?:\d{1,2}:)?[0-5]?\d:[0-5]\d)(?:[.,]\d{1,3})?[\])]?(?=[ \t]|$)[ \t]*(?:-[ \t]+)?/;

const seconds = (stamp: string) => stamp.split(":").reduce((sum, part) => sum * 60 + Number(part), 0);
const rising = (stamps: string[]) => stamps.every((s, i) => i === 0 || seconds(s) >= seconds(stamps[i - 1]!));
const flat = (text: string) => text.replace(/\s+/g, " ").trim();

/** The time at which a quoted passage is said: the last time written at or before it in the stored passage around it. Null: no such time. */
export function placeInTranscript(passage: string, quote: string): string | null {
  const whole = flat(passage);
  const wanted = flat(quote);
  if (!wanted) return null;
  const at = whole.indexOf(wanted);
  if (at < 0) return null;
  const marks = [...whole.matchAll(BRACKETED)];
  if (marks.length < 2 || !rising(marks.map((m) => m[1]!))) return null;
  // a quote that begins with its own time is at that time
  const before = marks.filter((m) => m.index <= at);
  return before.at(-1)?.[1] ?? null;
}

/**
 * Where a passage of a transcript is in the recording, as the words of a citation; `shown` is the part of it that was used. "from 2:05" when that part begins
 * with a time, "around 2:05" when words come before its first time. Null: the passage is not a transcript (the rule above), or the part used holds no time.
 */
export function passageTime(passage: string, shown: string = passage): string | null {
  const marks = [...flat(passage).matchAll(BRACKETED)];
  if (marks.length < 2 || !rising(marks.map((m) => m[1]!))) return null;
  const first = [...flat(shown).matchAll(BRACKETED)][0];
  return first ? `${first.index === 0 ? "from" : "around"} ${first[1]}` : null;
}

/**
 * A pasted transcript, with the times that begin its lines written as "[2:05]" at the start of a paragraph of their own, so that they are still found after
 * the text is cut into passages. Only when at least three lines begin with a time and the times never go backwards; otherwise the text is returned as it was.
 * No word is dropped.
 */
export function markTranscriptTimes(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const stamps = lines.map((line) => LINE_TIME.exec(line)).filter((m): m is RegExpExecArray => m !== null);
  if (stamps.length < 3 || !rising(stamps.map((m) => m[1]!))) return text;
  const out: string[] = [];
  for (const line of lines) {
    const m = LINE_TIME.exec(line);
    if (!m) {
      out.push(line);
      continue;
    }
    if (out.length && out.at(-1)!.trim() !== "") out.push("");
    const rest = line.slice(m[0].length);
    out.push(rest ? `[${m[1]}] ${rest}` : `[${m[1]}]`);
  }
  return out.join("\n");
}
