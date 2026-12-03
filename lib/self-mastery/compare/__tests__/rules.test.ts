// @vitest-environment node
import { describe, expect, it } from "vitest";
import { MAX_REASON_CHARS, anchorOf, comparisonOf, quotesAreSent, readComparison, type Comparison } from "../rules";

const sent = ["Deep Work\nProtect long blocks of time. Rules beat willpower.", "Make Time\nPick one highlight each day."];
const answer = (verdict: string, reasons: string[]) => JSON.stringify({ verdict, books: reasons.map((reason, i) => ({ n: i + 1, reason })) });

describe("quoted words", () => {
  it("must have been sent for that book", () => {
    expect(quotesAreSent("It says “Rules beat willpower”.", sent[0]!)).toBe(true);
    expect(quotesAreSent('It says "rules  beat willpower."', sent[0]!)).toBe(true);
    expect(quotesAreSent("Nothing quoted, the author's way.", sent[0]!)).toBe(true);
    expect(quotesAreSent('It says "willpower beats rules".', sent[0]!)).toBe(false);
    expect(quotesAreSent('It says "one highlight".', sent[0]!)).toBe(false);
    expect(quotesAreSent('It says "rules beat', sent[0]!)).toBe(false);
  });
});

describe("reading a comparison", () => {
  it("takes a verdict and a reason for every book", () => {
    expect(readComparison(answer("partly", ['Blocks: "long blocks of time".', "One highlight."]), sent)).toEqual({ stance: "partly", reasons: ['Blocks: "long blocks of time".', "One highlight."] });
  });
  it.each([
    ["not JSON", "no"],
    ["another verdict", answer("mostly", ["a", "b"])],
    ["a book missing", answer("agree", ["a"])],
    ["a book twice", '{"verdict":"agree","books":[{"n":1,"reason":"a"},{"n":1,"reason":"b"}]}'],
    ["a book that was not sent", '{"verdict":"agree","books":[{"n":1,"reason":"a"},{"n":3,"reason":"b"}]}'],
    ["a blank reason", answer("agree", ["a", "  "])],
    ["words in quotes from the other book", answer("agree", ['"one highlight"', "b"])],
  ])("is nothing at all: %s", (_, content) => {
    expect(readComparison(content, sent)).toBeNull();
  });
  it("cuts a long reason, after the quotes were checked", () => {
    expect(readComparison(answer("agree", ["x".repeat(500), "b"]), sent)!.reasons[0]).toHaveLength(MAX_REASON_CHARS);
    expect(readComparison(answer("agree", [`${"x ".repeat(200)}"never sent"`, "b"]), sent)).toBeNull();
  });
});

describe("which saved comparison belongs to an idea", () => {
  const saved: Comparison = { stance: "agree", comparedAt: "2026-12-03T10:00:00Z", lessons: 2, reasons: new Map([["a", "r"], ["b", "r"]]) };
  const all = new Map([["a", saved]]);
  it("only the one made of exactly its lessons, filed under the smallest id", () => {
    expect(anchorOf(["b", "a"])).toBe("a");
    expect(comparisonOf(["b", "a"], all)).toBe(saved);
    expect(comparisonOf(["a", "b", "c"], all)).toBeNull();
    expect(comparisonOf(["a", "c"], all)).toBeNull();
    expect(comparisonOf(["a"], all)).toBeNull();
  });
  it("an answer about three lessons is not one about the two that are left when the third was deleted with its reason", () => {
    // as read after the deletion: two reasons remain, three lessons were compared
    expect(comparisonOf(["a", "b"], new Map([["a", { ...saved, lessons: 3 }]]))).toBeNull();
  });
});
