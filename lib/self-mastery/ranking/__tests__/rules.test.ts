import { describe, expect, it } from "vitest";
import { coreAllowed, coreFirst, MAX_REASON_CHARS, readRanking, TIERS } from "../rules";

const line = (n: number, group = "useful", reason = "because") => ({ n, group, reason });
const answer = (ideas: unknown[]) => JSON.stringify({ ideas });

describe("the limit on core ideas", () => {
  it("is a fifth rounded up, at least one", () => {
    expect([0, 1, 4, 5, 6, 10, 11, 100].map(coreAllowed)).toEqual([1, 1, 1, 1, 2, 2, 3, 20]);
  });
});

describe("reading the AI's ranking", () => {
  it("takes a whole one, in the answer's order, also from a code fence", () => {
    const out = readRanking("```json\n" + answer([line(2, "core", "  the\n base "), line(1, "nice")]) + "\n```", 2);
    expect(out).toEqual({ ranked: [{ n: 2, tier: "core", reason: "the base" }, { n: 1, tier: "nice", reason: "because" }], lowered: 0 });
  });
  it.each([
    ["one missing", answer([line(1)])],
    ["one twice", answer([line(1), line(1)])],
    ["one too many", answer([line(1), line(2), line(3)])],
    ["a number nobody sent", answer([line(1), line(3)])],
    ["number zero", answer([line(0), line(1)])],
    ["half a number", answer([line(1), line(1.5)])],
    ["a number as words", answer([line(1), { n: "2", group: "core", reason: "r" }])],
    ["an invented group", answer([line(1), line(2, "essential")])],
    ["a group in capitals", answer([line(1), line(2, "Core")])],
    ["no reason", answer([line(1), { n: 2, group: "core" }])],
    ["a blank reason", answer([line(1), line(2, "core", " \n ")])],
    ["cut off", answer([line(1), line(2)]).slice(0, -4)],
    ["not an object", "[]"],
    ["words", "Here is your ranking."],
  ])("saves nothing from an answer with %s", (_name, content) => {
    expect(readRanking(content, 2)).toBeNull();
  });
  it("keeps the core ideas listed first up to the limit and counts the ones made useful", () => {
    const out = readRanking(answer([line(5, "core"), line(2, "core"), line(1, "nice"), line(4, "core"), line(3, "core"), line(6, "core")]), 6)!;
    expect(out.ranked.map((r) => [r.n, r.tier])).toEqual([[5, "core"], [2, "core"], [1, "nice"], [4, "useful"], [3, "useful"], [6, "useful"]]);
    expect(out.lowered).toBe(3);
  });
  it("cuts a long reason on a whole character", () => {
    const [only] = readRanking(answer([line(1, "core", `${"r".repeat(MAX_REASON_CHARS - 2)}😀tail`)]), 1)!.ranked;
    expect(only!.reason).toBe(`${"r".repeat(MAX_REASON_CHARS - 2)}…`);
    expect(readRanking(answer([line(1, "core", "r".repeat(MAX_REASON_CHARS))]), 1)!.ranked[0]!.reason).toHaveLength(MAX_REASON_CHARS);
  });
});

describe("core first", () => {
  it("core, useful, nice to know, then what has no group; within each the order given", () => {
    const tiers: Record<string, (typeof TIERS)[number] | undefined> = { a: "nice", b: undefined, c: "useful", d: "core", e: "useful", f: "core" };
    expect(coreFirst(Object.keys(tiers), (k) => tiers[k]).join("")).toBe("dfceab");
  });
});
