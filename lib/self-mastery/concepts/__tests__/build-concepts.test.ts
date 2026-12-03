// @vitest-environment node
import { describe, expect, it } from "vitest";
import { buildConcepts, type LessonIdea } from "../build-concepts";

let n = 0;
function lesson(bookId: string, rank: number, title: string, claim: string, extra: Partial<LessonIdea> = {}): LessonIdea {
  n += 1;
  return { lessonId: `l${String(n).padStart(3, "0")}`, bookId, bookTitle: `Book ${bookId}`, title, claim, quote: `quote ${n}`, page: n, rank, vector: null, vectorModel: null, ...extra };
}
const SPACE = ["Space your practice", "Spreading study sessions over days beats cramming them into one."] as const;
const SPACED = ["Spaced practice beats cramming", "Study spread across several days is remembered better than one cramming session."] as const;
/** Lessons that share no word with anything. */
const filler = (bookId: string, from: number, count: number) => Array.from({ length: count }, (_, i) => lesson(bookId, from + i, `t${bookId}${i}x`, `u${bookId}${i}x v${bookId}${i}x`));

describe("the concept map", () => {
  it("one entry for an idea two books share, with each book's own wording, quote and lesson", () => {
    const a = lesson("A", 0, ...SPACE);
    const b = lesson("B", 0, ...SPACED);
    const [first, ...rest] = buildConcepts([a, b]);
    expect(rest).toEqual([]);
    expect(first).toMatchObject({ id: a.lessonId, name: SPACE[0], sentence: SPACE[1], bookCount: 2, core: true, joinedBy: "words", why: "Core: 2 of your books say it." });
    expect(first!.sources.map((s) => [s.bookTitle, s.title, s.claim, s.quote, s.lessonId])).toEqual([
      ["Book A", SPACE[0], SPACE[1], a.quote, a.lessonId],
      ["Book B", SPACED[0], SPACED[1], b.quote, b.lessonId],
    ]);
  });

  it("two lessons of the SAME book are never merged", () => {
    expect(buildConcepts([lesson("A", 0, ...SPACE), lesson("A", 1, ...SPACE)])).toHaveLength(2);
  });

  it("an entry holds at most one lesson per book, even when a second one of that book also matches", () => {
    const out = buildConcepts([lesson("A", 0, ...SPACE), lesson("B", 0, ...SPACE), lesson("B", 1, ...SPACE)]);
    expect(out.map((c) => c.sources.map((s) => s.bookId))).toEqual([["A", "B"], ["B"]]);
  });

  it("a lesson joins only if it matches EVERY lesson of the entry (no chain of near-matches)", () => {
    const x = lesson("A", 0, "alpha beta gamma delta", "");
    const y = lesson("B", 0, "alpha beta gamma delta epsilon zeta", ""); // near x and near z
    const z = lesson("C", 0, "gamma delta epsilon zeta eta", ""); // near y, not near x
    const out = buildConcepts([x, y, z]);
    expect(out.map((c) => c.sources.map((s) => s.lessonId).sort())).toEqual([[x.lessonId, y.lessonId].sort(), [z.lessonId]]);
  });

  it("when a lesson matches two entries it joins the closer one", () => {
    const far = lesson("A", 0, "alpha beta gamma delta kappa lambda", "");
    const close = lesson("A", 1, "alpha beta gamma delta epsilon", "");
    const other = lesson("B", 5, "alpha beta gamma delta epsilon zeta", "");
    const out = buildConcepts([far, close, other, ...filler("B", 0, 5)]);
    const entry = out.find((c) => c.bookCount === 2)!;
    expect(entry.sources.map((s) => s.lessonId).sort()).toEqual([close.lessonId, other.lessonId].sort());
  });

  it("ranking: shared ideas first (more books first), then ideas near the top of their book's lesson list; one line says why", () => {
    const lessons = [
      ...filler("A", 0, 3),
      lesson("A", 3, ...SPACE),
      lesson("B", 0, ...SPACED),
      lesson("A", 4, "Ask open questions", "Questions that start with how or what get the other side talking and reveal their constraints."),
      lesson("B", 1, "Open questions reveal constraints", "Asking how and what questions gets the other side talking and shows their limits."),
      lesson("C", 0, "Ask open questions", "Questions that start with how or what get the other side talking and reveal their constraints."),
      ...filler("C", 1, 4),
    ];
    const out = buildConcepts(lessons);
    expect(out[0]).toMatchObject({ bookCount: 3, why: "Core: 3 of your books say it." });
    expect(out[1]).toMatchObject({ bookCount: 2 });
    const singles = out.slice(2);
    expect(singles.every((c) => c.bookCount === 1 && c.joinedBy === null)).toBe(true);
    // core singles (top of their book's lesson list) come before the rest
    const firstNonCore = singles.findIndex((c) => !c.core);
    expect(firstNonCore).toBeGreaterThan(0);
    expect(singles.slice(firstNonCore).some((c) => c.core)).toBe(false);
    expect(singles[0]).toMatchObject({ name: "tA0x", why: "Core: near the top of the lesson list of Book A (number 1 of 5)." });
    expect(singles[firstNonCore]!.why).toMatch(/^One book: number \d+ of \d+ on the lesson list of Book [ABC]\.$/);
  });

  it("an idea of more books comes first and is core even from far down its books' lists; names do not decide the order", () => {
    // each book: its own top lesson (named to sort first), then fillers; the shared ideas sit far from the top
    const book = (id: string, at: Record<number, readonly [string, string]>) =>
      Array.from({ length: 10 }, (_, i) => {
        const text = at[i];
        return text ? lesson(id, i, ...text) : lesson(id, i, i === 0 ? `AAA${id}x` : `t${id}${i}x`, `u${id}${i}x v${id}${i}x`);
      });
    const two = ["zebra stripes confuse flies", "yellow zebra stripes confuse biting flies"] as const;
    const three = ["whales navigate by song", "wandering whales navigate long distances by song"] as const;
    const out = buildConcepts([...book("A", { 5: two, 8: three }), ...book("B", { 5: two, 8: three }), ...book("C", { 8: three })]);
    expect(out.slice(0, 2).map((c) => [c.name, c.bookCount, c.core])).toEqual([
      [three[0], 3, true],
      [two[0], 2, true],
    ]);
    expect(out[2]).toMatchObject({ name: "AAAAx", bookCount: 1, core: true });
    // every core entry is before every other one
    expect(out.map((c) => c.core)).toEqual([...out.map((c) => c.core)].sort((a, b) => Number(b) - Number(a)));
  });

  it("among ideas of equally many books, the one nearer the top of its book's list comes first", () => {
    const out = buildConcepts([lesson("A", 0, "AAA late", "uq1x vq1x"), lesson("A", 1, "AAB late", "uq2x vq2x"), lesson("B", 0, "zzz top", "uq3x vq3x")]);
    expect(out.map((c) => c.name)).toEqual(["AAA late", "zzz top", "AAB late"]);
  });

  it("the top fifth of a book's list is core, the next lesson is not", () => {
    const out = buildConcepts(filler("A", 0, 10));
    expect(out.map((c) => c.core)).toEqual([true, true, false, false, false, false, false, false, false, false]);
    expect(out[2]!.why).toBe("One book: number 3 of 10 on the lesson list of Book A.");
    expect(out[1]!.why).toBe("Core: near the top of the lesson list of Book A (number 2 of 10).");
  });

  it("places are counted among the lessons shown, even when the stored order has gaps", () => {
    const out = buildConcepts([lesson("A", 7, "one two three", ""), lesson("A", 2, "four five six", "")]);
    expect(out.map((c) => c.why)).toEqual(["Core: near the top of the lesson list of Book A (number 1 of 2).", "One book: number 2 of 2 on the lesson list of Book A."]);
    expect(out.map((c) => [c.name, c.sources[0]!.position, c.sources[0]!.of])).toEqual([
      ["four five six", 1, 2],
      ["one two three", 2, 2],
    ]);
  });

  it("no line claims a place in the book: the order behind it is the lesson list's, not the book's", () => {
    // the idea from the LAST page stands at the top of the list
    const out = buildConcepts([{ ...lesson("A", 0, "one two three", ""), page: 300 }, { ...lesson("A", 1, "four five six", ""), page: 2 }]);
    expect(out.map((c) => c.name)).toEqual(["one two three", "four five six"]);
    for (const c of out) expect(c.why).not.toMatch(/front|of its book|in the book|picked|page/i);
  });

  it("the same lessons in any order give the same map", () => {
    const lessons = [...filler("A", 0, 4), lesson("A", 4, ...SPACE), lesson("B", 0, ...SPACED), ...filler("B", 1, 3)];
    expect(buildConcepts([...lessons].reverse())).toEqual(buildConcepts(lessons));
  });

  it("an entry joined with vectors says so", () => {
    const v = { vector: [1, 0.1], vectorModel: "openai:m" };
    const out = buildConcepts([lesson("A", 0, "Name feelings", "Say the emotion you notice and the person calms.", v), lesson("B", 0, "Label it", "Putting words on a feeling you notice lowers its force.", v)]);
    expect(out).toHaveLength(1);
    expect(out[0]!.joinedBy).toBe("meaning");
  });

  it("identical wording made of small words only is still one entry; different such wording is not", () => {
    expect(buildConcepts([lesson("A", 0, "To be or not to be", ""), lesson("B", 0, "To be or not to be", "")])).toHaveLength(1);
    expect(buildConcepts([lesson("A", 0, "To be or not to be", ""), lesson("B", 0, "Why we do it", "")])).toHaveLength(2);
  });

  it("an entry that shares just enough words for vectors is still compared", () => {
    // 2 of 15 content words in common: above the vector floor, far below the word limit
    const v = { vector: [1, 0], vectorModel: "openai:m" };
    const words = (p: string) => `alpha beta ${Array.from({ length: 6 }, (_, i) => `${p}${i}x`).join(" ")}`;
    expect(buildConcepts([lesson("A", 0, words("q"), "", v), lesson("B", 0, words("r"), "", v)])).toHaveLength(1);
  });

  it("no lessons, no entries", () => {
    expect(buildConcepts([])).toEqual([]);
  });
});

describe("an AI ranking of a book decides instead of the list place", () => {
  const ten = (bookId: string, tiers: (("core" | "useful" | "nice") | undefined)[]) => tiers.map((tier, i) => lesson(bookId, i, `t${bookId}${i}q`, `u${bookId}${i}q v${bookId}${i}q`, { tier, rankedBook: true }));

  it("core wherever it stands, useful and nice to know even at the top, each said so", () => {
    const [top, second, last] = ten("R", ["nice", "useful", "core"]);
    const out = buildConcepts([top!, second!, last!]);
    expect(out.map((c) => [c.id, c.core, c.why])).toEqual([
      [last!.lessonId, true, "Core: your AI ranked it core in Book R."],
      [top!.lessonId, false, "One book: your AI ranked it nice to know in Book R."],
      [second!.lessonId, false, "One book: your AI ranked it useful in Book R."],
    ]);
  });

  it("an idea two books share stays core, whatever either ranking says", () => {
    const [first] = buildConcepts([lesson("A", 0, ...SPACE, { tier: "nice", rankedBook: true }), lesson("B", 0, ...SPACED, { tier: "nice", rankedBook: true })]);
    expect(first).toMatchObject({ core: true, bookCount: 2, why: "Core: 2 of your books say it." });
  });

  it("a lesson added after the ranking is placed by the list and says it was added", () => {
    const out = buildConcepts([...ten("L", [undefined]), ...ten("M", ["core"])]);
    expect(out.find((c) => c.sources[0]!.bookTitle === "Book L")!.why).toBe("Core: near the top of the lesson list of Book L (number 1 of 1). It was added after that book was ranked.");
  });

  it("every core entry comes before every other one", () => {
    const out = buildConcepts([...ten("P", ["nice", "nice", "nice", "nice", "core"]), ...filler("Q", 0, 5)]);
    const flags = out.map((c) => c.core);
    expect(flags.lastIndexOf(true)).toBeLessThan(flags.indexOf(false));
    expect(flags.filter(Boolean)).toHaveLength(2);
  });
});
