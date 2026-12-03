import { describe, expect, it } from "vitest";
import { countWords } from "@/lib/self-mastery/reading-time";
import { FEED_IDEA_WORDS, firstSentences, shortIdea } from "../short";

/** `n` sentences of ten words. */
const text = (n: number, w = "word") => Array.from({ length: n }, (_, i) => `S${i} ${Array(9).fill(w).join(" ")}.`).join(" ");

describe("a feed idea reads in about a minute", () => {
  it("one that already does is left as it is", () => {
    const idea = { title: "T", why: text(10), action: text(9) };
    expect(shortIdea(idea)).toEqual({ why: idea.why, action: idea.action, shortened: false });
  });
  it("a longer one is cut at the end of a sentence, keeping room for what to do; nothing is reworded", () => {
    const idea = { title: "Space your practice", why: text(30), action: text(12, "do") };
    const out = shortIdea(idea);
    expect(out.shortened).toBe(true);
    expect(idea.why.startsWith(out.why!)).toBe(true);
    expect(idea.action.startsWith(out.action!)).toBe(true);
    expect([out.why!.endsWith("."), out.action!.endsWith(".")]).toEqual([true, true]);
    expect(countWords([idea.title, out.why, out.action])).toBeLessThanOrEqual(FEED_IDEA_WORDS);
    expect(countWords([out.action])).toBeGreaterThanOrEqual(90);
  });
  it("a short 'what to do' stays whole and the room goes to why", () => {
    const out = shortIdea({ title: "T", why: text(30), action: "Come back tomorrow." });
    expect(out.action).toBe("Come back tomorrow.");
    expect(countWords([out.why])).toBeGreaterThanOrEqual(180);
  });
  it("one endless sentence can't be cut at a sentence: it is shown whole and not called shortened", () => {
    const long = `${Array(400).fill("word").join(" ")}.`;
    expect(shortIdea({ title: "T", why: long, action: null })).toEqual({ why: long, action: null, shortened: false });
  });
  it("an abbreviation inside a sentence doesn't end it", () => {
    expect(firstSentences("Use a cue, e.g. a kettle. Then stop.", 3)).toBe("Use a cue, e.g. a kettle.");
  });
});
