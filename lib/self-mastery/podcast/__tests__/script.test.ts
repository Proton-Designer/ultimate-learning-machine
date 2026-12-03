import { describe, expect, it } from "vitest";
import { HOSTS, MAX_LINE_CHARS, MAX_SCRIPT_CHARS, MAX_TITLE_CHARS, MAX_WORDS, MIN_LINES, MIN_WORDS, fromScript, minutes, readEpisode, toScript, wordCount } from "../script";

const words = (n: number, w = "word") => Array.from({ length: n }, () => w).join(" ");
const turns = (n: number, each = 30) => Array.from({ length: n }, (_, i) => ({ speaker: i % 2 ? "B" : "A", text: words(each) }));
const answer = (lines: unknown, title: string | undefined = "Two at the market") => JSON.stringify({ title, lines });
const read = (lines: unknown, title?: string) => readEpisode(answer(lines, title), "The chapter");

describe("reading the AI's conversation", () => {
  it("takes both hosts by letter or name, in a code fence too, and leaves out anyone else and empty lines", () => {
    const lines = [...turns(6), { speaker: "Narrator", text: words(30) }, { speaker: "alex", text: "Alex speaking." }, { speaker: " Sam ", text: "Sam speaking." }, { speaker: "A", text: "  " }];
    const out = readEpisode("```json\n" + answer(lines) + "\n```", "x")!;
    expect(out.lines).toHaveLength(8);
    expect(out.lines.slice(-2)).toEqual([{ speaker: "a", text: "Alex speaking." }, { speaker: "b", text: "Sam speaking." }]);
    expect([HOSTS.a, HOSTS.b]).toEqual(["Alex", "Sam"]);
  });
  it.each<[string, string]>([
    ["not JSON", "here is your podcast"],
    ["no lines", '{"title":"t"}'],
    ["lines not a list", '{"lines":"a"}'],
    ["too few lines", answer(turns(MIN_LINES - 1, 60))],
    ["too few words", answer(turns(8, Math.floor(MIN_WORDS / 8) - 1))],
    ["one person only", answer(turns(8).map((l) => ({ ...l, speaker: "A" })))],
  ])("is not a conversation: %s", (_name, content) => {
    expect(readEpisode(content, "t")).toBeNull();
  });
  it("a long one keeps its first whole lines inside the word and character limits", () => {
    const many = read(turns(60, 30))!;
    expect(wordCount(many.lines)).toBeLessThanOrEqual(MAX_WORDS);
    expect(wordCount(many.lines)).toBeGreaterThan(MAX_WORDS - 30);
    expect(many.lines.every((l) => l.text === words(30))).toBe(true);
    const longWords = read(turns(40, 20).map((l) => ({ ...l, text: words(20, "x".repeat(25)) })))!;
    expect(toScript(longWords.lines).length).toBeLessThanOrEqual(MAX_SCRIPT_CHARS);
    expect(MAX_SCRIPT_CHARS).toBeLessThanOrEqual(8000); // the database's limit
  });
  it("it ends at the first line that does not fit: no shorter line from further on is slipped in", () => {
    const lines = [...turns(30, 30), { speaker: "A", text: words(150) }, { speaker: "B", text: words(5, "tail") }, ...turns(4, 5)];
    expect(read(lines)!.lines).toHaveLength(30);
  });
  it("a single huge line is cut, and every line is one line of text the database takes", () => {
    const out = read([{ speaker: "A", text: words(400) }, ...turns(8), { speaker: "B", text: "half \ud83d of\u0000 one\nand a break" }, { speaker: "A", text: `${"a".repeat(MAX_LINE_CHARS - 1)}😀 tail` }])!;
    expect(out.lines[0]!.text.length).toBeLessThanOrEqual(MAX_LINE_CHARS);
    expect(out.lines.at(-2)!.text).toBe("half � of one and a break");
    expect(out.lines.at(-1)!.text).toBe("a".repeat(MAX_LINE_CHARS - 1));
  });
  it("the title: one line, short, whole characters, with the chapter's as a fallback", () => {
    expect(read(turns(8))!.title).toBe("Two at the market");
    expect(readEpisode(answer(turns(8), "  "), "The chapter")!.title).toBe("The chapter");
    expect(readEpisode(JSON.stringify({ lines: turns(8) }), "  ")!.title).toBe("An episode");
    expect(read(turns(8), `a\nb ${"t".repeat(400)}`)!.title).toHaveLength(MAX_TITLE_CHARS);
    expect(read(turns(8), `${"t".repeat(MAX_TITLE_CHARS - 1)}😀`)!.title).toBe("t".repeat(MAX_TITLE_CHARS - 1));
  });
});

describe("as saved text", () => {
  it("goes there and back; anything else in the text is left out", () => {
    const lines = [{ speaker: "a" as const, text: "Hello: A: not a new line." }, { speaker: "b" as const, text: "B: still Sam." }];
    expect(fromScript(toScript(lines))).toEqual(lines);
    expect(fromScript("C: nobody\n\nA: yes\nplain")).toEqual([{ speaker: "a", text: "yes" }]);
  });
  it("says about how long it is", () => {
    expect(minutes([{ speaker: "a", text: words(750) }])).toBe(5);
    expect(minutes([{ speaker: "a", text: words(750) }], 2)).toBe(3);
    expect(minutes([{ speaker: "a", text: "short" }])).toBe(1);
  });
});
