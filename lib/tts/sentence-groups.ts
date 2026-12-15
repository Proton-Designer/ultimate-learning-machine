// Text cut into a few sentences at a time, for reading aloud: the first piece is small, so the natural voice starts fast, and no
// piece is longer than one /api/tts request may be. Pure.

/** The first piece: about one sentence, so playback starts quickly. */
export const FIRST_GROUP_CHARS = 220;
/** Every later piece. Well under TTS_MAX_CHARS (4000). */
export const GROUP_CHARS = 900;

function sentences(text: string): string[] {
  const found = text.replace(/\s+/g, " ").trim().match(/[^.!?]+(?:[.!?]+["”'’)]*|$)\s*/g);
  return (found ?? []).map((s) => s.trim()).filter(Boolean);
}

/** Splits a sentence that is longer than `max` on spaces (never mid-word unless a single word is longer than `max`). */
function cut(sentence: string, max: number): string[] {
  if (sentence.length <= max) return [sentence];
  const out: string[] = [];
  let line = "";
  for (const word of sentence.split(" ")) {
    if (word.length > max) {
      if (line) out.push(line);
      for (let i = 0; i < word.length; i += max) out.push(word.slice(i, i + max));
      line = "";
      continue;
    }
    const next = line ? `${line} ${word}` : word;
    if (next.length > max) {
      out.push(line);
      line = word;
    } else line = next;
  }
  if (line) out.push(line);
  return out;
}

export function sentenceGroups(text: string, first = FIRST_GROUP_CHARS, rest = GROUP_CHARS): string[] {
  const groups: string[] = [];
  let current = "";
  for (const sentence of sentences(text)) {
    const max = groups.length === 0 ? first : rest;
    for (const piece of cut(sentence, max)) {
      const limit = groups.length === 0 ? first : rest;
      const joined = current ? `${current} ${piece}` : piece;
      if (joined.length > limit && current) {
        groups.push(current);
        current = piece;
      } else current = joined;
    }
  }
  if (current) groups.push(current);
  return groups;
}
