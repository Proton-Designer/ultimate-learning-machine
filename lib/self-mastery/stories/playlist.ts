import { buildDocWords, type DocWords } from "@/lib/reader/doc-words";
import type { ReaderBlock } from "@/lib/reader/types";

/**
 * All the stories as ONE text for the reader's narrator: each story is its title (read as a sentence, so the listener hears a new one start) and its
 * paragraphs. `starts[i]` is the first word of story i; playing on past it is how the next story follows by itself.
 */
export function playlist(stories: readonly { title: string; story: string }[]): { words: DocWords; starts: number[] } {
  const blocks: ReaderBlock[] = [];
  const firstBlock: number[] = [];
  for (const s of stories) {
    firstBlock.push(blocks.length);
    const title = /[.!?]["”'’)]*$/.test(s.title) ? s.title : `${s.title}.`;
    for (const text of [title, ...s.story.split(/\n+/)]) blocks.push({ kind: "p", text, firstWord: 0 });
  }
  const words = buildDocWords({ blocks });
  // every story begins with its title block, which is never empty
  const starts = firstBlock.map((block) => words.blockStarts[words.blockIds.indexOf(block)]!);
  return { words, starts };
}

/** The story that holds this word. */
export function storyAt(starts: readonly number[], word: number): number {
  let at = 0;
  for (let i = 0; i < starts.length && starts[i]! <= word; i++) at = i;
  return at;
}
