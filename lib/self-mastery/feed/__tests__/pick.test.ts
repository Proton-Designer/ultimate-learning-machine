import { describe, expect, it } from "vitest";
import { pickIdeas, type Candidate } from "../pick";

const idea = (id: string, over: Partial<Candidate> = {}): Candidate => ({ id, tier: "useful", answeredAt: null, ...over });
const many = (n: number, over: Partial<Candidate> = {}) => Array.from({ length: n }, (_, i) => idea(`p${i}`, over));
const none = new Map<string, string[]>();
const first = () => 0;

describe("which ideas a visit of the feed holds", () => {
  it("ideas with no answered card come first, then the others, the longest unanswered first", () => {
    const list = [idea("seen-lately", { answeredAt: "2026-12-02T10:00:00Z" }), idea("new1"), idea("seen-long-ago", { answeredAt: "2026-11-01T10:00:00Z" }), idea("new2")];
    expect(pickIdeas(list, none, 24, first)).toEqual(["new1", "new2", "seen-long-ago", "seen-lately"]);
  });
  it("core before the rest before nice to know, in both halves", () => {
    const list = [idea("n", { tier: "nice" }), idea("u"), idea("c", { tier: "core" }), idea("su", { answeredAt: "2026-11-01T00:00:00Z" }), idea("sc", { tier: "core", answeredAt: "2026-12-01T00:00:00Z" })];
    expect(pickIdeas(list, none, 24, first)).toEqual(["c", "u", "n", "sc", "su"]);
  });
  it("when the never answered can't all fit, a visit starts at another place in them, and wraps", () => {
    expect(pickIdeas(many(6), none, 3, () => 0)).toEqual(["p0", "p1", "p2"]);
    expect(pickIdeas(many(6), none, 3, () => 0.5)).toEqual(["p3", "p4", "p5"]);
    expect(pickIdeas(many(6), none, 3, () => 0.99)).toEqual(["p5", "p0", "p1"]);
  });
  it("a group that fits whole keeps its order; only the group that doesn't is turned", () => {
    const list = [idea("c1", { tier: "core" }), idea("c2", { tier: "core" }), ...many(4)];
    expect(pickIdeas(list, none, 4, () => 0.5)).toEqual(["c1", "c2", "p2", "p3"]);
  });
  it("an idea comes after what it builds on, also when the turn or the cut would have left that out", () => {
    expect(pickIdeas(many(6), new Map([["p3", ["p0"]]]), 3, () => 0.5)).toEqual(["p0", "p3", "p4"]);
    expect(pickIdeas([idea("a"), idea("b", { tier: "nice" })], new Map([["a", ["b"]]]), 1, first)).toEqual(["b"]);
  });
  it("an idea already answered isn't pulled in front of the ones never answered", () => {
    expect(pickIdeas([idea("a"), idea("old", { answeredAt: "2026-11-01T00:00:00Z" })], new Map([["a", ["old"]]]), 24, first)).toEqual(["a", "old"]);
  });
  it("holds no more than asked", () => {
    expect(pickIdeas(many(40), none, 24, first)).toHaveLength(24);
  });
});
