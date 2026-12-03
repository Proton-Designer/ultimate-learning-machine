// All saved parts as ONE text for the reader's narrator, so one part follows another by itself. Each line is its own paragraph (the narrator never speaks past a
// paragraph's end in one go, so each line can have its own voice). Pure.
import { blockSlotOf, buildDocWords, type DocWords } from "@/lib/reader/doc-words";
import type { ReaderBlock } from "@/lib/reader/types";
import { HOSTS, type Line, type Speaker } from "./script";

export function playlist(parts: readonly { title: string; lines: readonly Line[] }[], sayNames: boolean): { words: DocWords; starts: number[]; speakerAt(word: number): Speaker } {
  const blocks: ReaderBlock[] = [];
  const speakers: Speaker[] = [];
  const firstBlock: number[] = [];
  for (const part of parts) {
    firstBlock.push(blocks.length);
    const title = /[.!?]["”'’)]*$/.test(part.title) ? part.title : `${part.title}.`;
    blocks.push({ kind: "p", text: title, firstWord: 0 });
    speakers.push("a");
    for (const line of part.lines) {
      blocks.push({ kind: "p", text: sayNames ? `${HOSTS[line.speaker]}: ${line.text}` : line.text, firstWord: 0 });
      speakers.push(line.speaker);
    }
  }
  const words = buildDocWords({ blocks });
  // every part begins with its title block, which is never empty
  const starts = firstBlock.map((block) => words.blockStarts[words.blockIds.indexOf(block)]!);
  return { words, starts, speakerAt: (word) => speakers[words.blockIds[blockSlotOf(words, word)] ?? 0] ?? "a" };
}
