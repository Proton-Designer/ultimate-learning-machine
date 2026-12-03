import { describe, expect, it } from "vitest";
import { CHOICE_MAX, loadChoices, mixChoices, OTHERS, sameAnswer } from "../choices";

describe("mixChoices", () => {
  it("the right answer once among three others", () => {
    for (let i = 0; i < 50; i++) {
      const got = mixChoices("right", ["a", "b", "c", "d", "e"])!;
      expect(got).toHaveLength(OTHERS + 1);
      expect(got.filter((g) => g === "right")).toHaveLength(1);
      expect(new Set(got).size).toBe(got.length);
    }
  });
  it("the right answer is not always in the same place", () => {
    const at = (r: number) => mixChoices("right", ["a", "b", "c"], () => r)!.indexOf("right");
    expect(new Set([0, 0.3, 0.6, 0.99].map(at)).size).toBeGreaterThan(1);
  });
  it("leaves out repeats, empty ones, the right answer in other spacing or capitals, and long ones", () => {
    const got = mixChoices("Right answer", ["right  ANSWER", "a", " A ", "", "b", "x".repeat(CHOICE_MAX + 1)])!;
    expect(got.map((g) => g.toLowerCase()).sort()).toEqual(["a", "b", "right answer"]);
  });
  it("offers none with fewer than two others, or when the right answer is empty or too long", () => {
    expect(mixChoices("right", ["a"])).toBeNull();
    expect(mixChoices(" ", ["a", "b"])).toBeNull();
    expect(mixChoices("x".repeat(CHOICE_MAX + 1), ["a", "b"])).toBeNull();
  });
});

describe("loadChoices", () => {
  type Answer = { data: unknown; error: unknown };
  function fake(card: Answer, others: Answer) {
    const calls: unknown[][][] = [];
    const client = {
      from() {
        const log: unknown[][] = [];
        calls.push(log);
        const q: Record<string, unknown> = {};
        for (const m of ["select", "eq", "neq", "is", "order"]) q[m] = (...a: unknown[]) => (log.push([m, ...a]), q);
        q.maybeSingle = async () => card;
        q.limit = async () => others;
        return q;
      },
    };
    return { client: client as never, calls };
  }
  const card = { data: { answer: "right", lesson_id: "l1", prompt_type: "why" }, error: null };
  const others = { data: [{ answer: "a" }, { answer: "b" }, { answer: "c" }], error: null };

  it("own cards only: this one, and others of the same kind from other lessons, none paused", async () => {
    const { client, calls } = fake(card, others);
    expect([...(await loadChoices(client, "me", "c1"))!].sort()).toEqual(["a", "b", "c", "right"]);
    expect(calls[0]).toEqual(expect.arrayContaining([["eq", "user_id", "me"], ["eq", "id", "c1"], ["is", "suspended_at", null], ["is", "books.deleted_at", null]]));
    expect(calls[1]).toEqual(expect.arrayContaining([["eq", "user_id", "me"], ["eq", "prompt_type", "why"], ["neq", "lesson_id", "l1"], ["is", "suspended_at", null], ["is", "books.deleted_at", null]]));
  });
  it("the answers of the feed's other questions are not given away", async () => {
    const rows = { data: [{ id: "c2", answer: "a" }, { id: "c3", answer: "b" }, { id: "c4", answer: "c" }], error: null };
    expect([...(await loadChoices(fake(card, rows).client, "me", "c1", ["c2"]))!].sort()).toEqual(["b", "c", "right"]);
  });
  it("no such card: none; a failed read throws", async () => {
    expect(await loadChoices(fake({ data: null, error: null }, others).client, "me", "c1")).toBeNull();
    await expect(loadChoices(fake({ data: null, error: new Error("x") }, others).client, "me", "c1")).rejects.toThrow("x");
    await expect(loadChoices(fake(card, { data: null, error: new Error("y") }).client, "me", "c1")).rejects.toThrow("y");
  });
  it("the same words are the same answer", () => {
    expect(sameAnswer(" A  b", "a B")).toBe(true);
    expect(sameAnswer("a", "b")).toBe(false);
  });
});
