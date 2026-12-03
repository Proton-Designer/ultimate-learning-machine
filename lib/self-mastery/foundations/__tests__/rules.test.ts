// @vitest-environment node
import { describe, expect, it } from "vitest";
import { foundationsFirst, readLinks } from "../rules";

const answer = (links: number[][]) => JSON.stringify({ ideas: links.map((builds_on, i) => ({ n: i + 1, builds_on })) });

describe("reading what builds on what", () => {
  it("takes every idea once with its links", () => {
    expect(readLinks(answer([[], [1], [1, 2]]), 3)).toEqual({ links: [{ n: 2, needs: 1 }, { n: 3, needs: 1 }, { n: 3, needs: 2 }], dropped: 0 });
    expect(readLinks("```json\n" + answer([[]]) + "\n```", 1)).toEqual({ links: [], dropped: 0 });
  });

  it.each([
    ["not JSON", "no"],
    ["an idea missing", answer([[], []])],
    ["an idea twice", '{"ideas":[{"n":1,"builds_on":[]},{"n":1,"builds_on":[]},{"n":2,"builds_on":[]}]}'],
    ["a number that was not sent", '{"ideas":[{"n":1,"builds_on":[]},{"n":2,"builds_on":[]},{"n":4,"builds_on":[]}]}'],
    ["no list", '{"ideas":[{"n":1},{"n":2,"builds_on":[]},{"n":3,"builds_on":[]}]}'],
  ])("is nothing at all: %s", (_, content) => {
    expect(readLinks(content, 3)).toBeNull();
  });

  it("ignores itself, numbers that were not sent and repeats, and keeps the first five", () => {
    const many = answer([[1, 9, 0, 1.5, 2, 2, 3, 4, 5, 6, 7], [], [], [], [], [], []]);
    expect(readLinks(many, 7)!.links.map((l) => l.needs)).toEqual([2, 3, 4, 5, 6]);
  });

  it("leaves out the link that would close a circle, taking the ideas in the order sent", () => {
    expect(readLinks(answer([[2], [1]]), 2)).toEqual({ links: [{ n: 1, needs: 2 }], dropped: 1 });
    // 1 on 2, 2 on 3, and 3 on 1 would go round through both
    expect(readLinks(answer([[2], [3], [1]]), 3)).toEqual({ links: [{ n: 1, needs: 2 }, { n: 2, needs: 3 }], dropped: 1 });
    // two ways to the same foundation are no circle
    expect(readLinks(answer([[], [1], [1], [2, 3]]), 4)!.dropped).toBe(0);
  });
});

describe("foundations first", () => {
  const order = (needs: Record<string, string[]>, items = ["a", "b", "c", "d"]) => foundationsFirst(items, (x) => x, new Map(Object.entries(needs)));
  it("puts every item after what it builds on, theirs first, in the order given; the rest keep their turn", () => {
    expect(order({ a: ["d"], d: ["c"] })).toEqual(["c", "d", "a", "b"]);
    expect(order({ a: ["c", "b"] })).toEqual(["b", "c", "a", "d"]);
    expect(order({})).toEqual(["a", "b", "c", "d"]);
  });
  it("passes over what is not there, and a circle cannot loop or lose an item", () => {
    expect(order({ b: ["gone"] })).toEqual(["a", "b", "c", "d"]);
    expect(order({ a: ["b"], b: ["a"] })).toEqual(["b", "a", "c", "d"]);
  });
});
