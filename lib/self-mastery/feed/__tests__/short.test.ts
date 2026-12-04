import { describe, expect, it } from "vitest";
import { countWords } from "@/lib/self-mastery/reading-time";
import { exampleForShort, FEED_IDEA_WORDS, FEED_SHORT_WORDS, firstSentences, quoteForShort, shortIdea } from "../short";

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

describe("a short feed card shows the book's own words", () => {
  const short = { title: "T", why: text(3), action: text(2) };
  it("whole, when the card is under half a minute and stays within a minute", () => {
    expect(quoteForShort(short, `  ${text(5)}  `)).toBe(text(5));
  });
  it("not when the card already takes half a minute", () => {
    const full = { title: "T", why: `${Array(FEED_SHORT_WORDS - 1).fill("word").join(" ")}.`, action: null };
    expect(quoteForShort(full, "Short quote.")).toBeNull();
    expect(quoteForShort({ ...full, title: "" }, "Short quote.")).toBe("Short quote.");
  });
  it("never cut: up to a minute exactly, one word more and it isn't shown", () => {
    const room = FEED_IDEA_WORDS - countWords([short.title, short.why, short.action]);
    expect(quoteForShort(short, Array(room).fill("q").join(" "))).not.toBeNull();
    expect(quoteForShort(short, Array(room + 1).fill("q").join(" "))).toBeNull();
  });
  it("none, or one with no words: nothing is shown", () => {
    for (const q of [null, undefined, "", "   ", "..."]) expect(quoteForShort(short, q)).toBeNull();
  });
});

describe("a short feed card shows the AI's example too", () => {
  const short = { title: "T", why: text(3), action: text(2) };
  const words = (n: number) => Array(n).fill("q").join(" ");
  const room = FEED_IDEA_WORDS - countWords([short.title, short.why, short.action]);
  it("whole, after the quote or without one", () => {
    expect(exampleForShort(short, text(4), ` ${text(4)} `)).toBe(text(4));
    expect(exampleForShort(short, null, text(4))).toBe(text(4));
  });
  it("not when the card with its quote already takes half a minute", () => {
    const quote = words(FEED_SHORT_WORDS - countWords([short.title, short.why, short.action]));
    expect(exampleForShort(short, quote, "One example.")).toBeNull();
    expect(exampleForShort(short, quote.slice(2), "One example.")).toBe("One example.");
  });
  it("never cut: up to a minute exactly with the quote counted, one word more and it isn't shown", () => {
    expect(exampleForShort(short, words(10), words(room - 10))).not.toBeNull();
    expect(exampleForShort(short, words(10), words(room - 9))).toBeNull();
  });
  it("none, or one with no words: nothing is shown", () => {
    for (const e of [null, undefined, "", "   ", "..."]) expect(exampleForShort(short, null, e)).toBeNull();
  });
});

describe("the idea itself comes first on a card", () => {
  it("a short card keeps it whole, and it counts when the quote and the example are weighed", () => {
    const card = { title: "T", idea: text(4), why: text(3), action: text(2) };
    expect(shortIdea(card)).toEqual({ idea: text(4), why: text(3), action: text(2), shortened: false });
    expect(quoteForShort(card, "Short quote.")).toBe("Short quote.");
    const half = { ...card, idea: text(5) };
    expect(quoteForShort(half, "Short quote.")).toBeNull();
    expect(exampleForShort(half, null, "One example.")).toBeNull();
  });
  it("a long card keeps the idea and cuts why and what to do to about a minute", () => {
    const out = shortIdea({ title: "T", idea: text(8), why: text(30), action: text(30) });
    expect(out.idea).toBe(text(8));
    expect(out.shortened).toBe(true);
    expect(countWords(["T", out.idea, out.why, out.action])).toBeLessThanOrEqual(FEED_IDEA_WORDS);
    expect(out.why).not.toBeNull();
    expect(out.action).not.toBeNull();
  });
  it("an idea longer than a minute is cut at a sentence and the card says it is shortened", () => {
    const out = shortIdea({ title: "T", idea: text(40), why: null, action: null });
    expect(countWords(["T", out.idea])).toBeLessThanOrEqual(FEED_IDEA_WORDS);
    expect(out.shortened).toBe(true);
  });
});
