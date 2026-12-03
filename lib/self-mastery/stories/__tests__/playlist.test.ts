import { describe, expect, it } from "vitest";
import { chunkFrom } from "@/lib/reader/narration";
import { playlist, storyAt } from "../playlist";

const list = [
  { title: "The first one", story: "Maya waits. She counts.\n\nThen she asks." },
  { title: "Is it the second?", story: "Sam tries it." },
];

describe("all stories as one reading", () => {
  it("each story starts with its title, and starts point at that word", () => {
    const { words, starts } = playlist(list);
    expect(starts).toEqual([0, 10]);
    expect(words.words.slice(starts[0], starts[0]! + 3)).toEqual(["The", "first", "one."]);
    expect(words.words.slice(starts[1])).toEqual(["Is", "it", "the", "second?", "Sam", "tries", "it."]);
  });
  it("the title is spoken on its own, and no spoken piece runs from one story into the next", () => {
    const { words, starts } = playlist(list);
    expect(chunkFrom(words, 0)!.text).toBe("The first one.");
    for (let at = 0; at < words.words.length; ) {
      const chunk = chunkFrom(words, at)!;
      expect(storyAt(starts, chunk.start)).toBe(storyAt(starts, chunk.end - 1));
      at = chunk.end;
    }
  });
  it("which story a word is in", () => {
    const { starts } = playlist(list);
    expect([0, 9, 10, 16].map((w) => storyAt(starts, w))).toEqual([0, 0, 1, 1]);
  });
  it("nothing to read", () => {
    expect(playlist([])).toEqual({ words: { words: [], blockStarts: [], blockIds: [] }, starts: [] });
  });
});
