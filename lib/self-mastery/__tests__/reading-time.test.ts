import { describe, expect, it } from "vitest";
import { countWords, readingTime, WORDS_PER_MINUTE } from "../reading-time";

const words = (n: number) => Array.from({ length: n }, () => "word").join(" ");

describe("reading time", () => {
  it("counts the words of every part given; signs standing alone and missing parts count nothing", () => {
    expect(countWords(["Spacing works", null, undefined, "", "  review — again,\n after 2 days. "])).toBe(7);
    expect(countWords(["état été", "ünd"])).toBe(3);
  });
  it("is the nearest whole minute at 200 words a minute, and says under one when that rounds to none", () => {
    expect(WORDS_PER_MINUTE).toBe(200);
    expect([0, 99, 100, 299, 300, 499, 500, 1000].map(readingTime)).toEqual(["under 1 min read", "under 1 min read", "about 1 min read", "about 1 min read", "about 2 min read", "about 2 min read", "about 3 min read", "about 5 min read"]);
    expect(readingTime(countWords([words(240), words(60)]))).toBe("about 2 min read");
  });
});
