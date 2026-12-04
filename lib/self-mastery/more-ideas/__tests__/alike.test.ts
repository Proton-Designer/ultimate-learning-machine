import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const rows: { id: string; title: string; core_claim: string | null; status: string }[] = [];
const chain: Record<string, unknown> = {};
for (const name of ["select", "eq", "in", "order"]) chain[name] = () => chain;
chain.range = async () => ({ data: rows, error: null });
vi.mock("@/lib/supabase/auth", () => ({ requireUser: async () => ({ supabase: { from: () => chain }, userId: "u" }) }));

import { alike, stemmed, stems } from "../alike";
import { loadMoreIdeas } from "../list";

const pair = (a: [string, string], b: [string, string]) => alike(stemmed({ title: a[0], claim: a[1] }), stemmed({ title: b[0], claim: b[1] }));

describe("ideas that use much the same words", () => {
  it("counts the words that carry meaning, with endings cut", () => {
    expect([...stems("The honest and the Honesty of profits, don't!")]).toEqual(["honest", "profit"]);
    expect([...stems("a success")]).toEqual(["succes"]);
  });
  it.each<[[string, string], [string, string]]>([
    [["Check local copyright law before reuse", "Readers outside the country must check local copyright law before using the file."], ["Check your local copyright laws", "Before reusing the file, check the copyright law where you are."]],
    [["Build a reputation for strict honesty", "Strict honesty earns a reputation that brings customers back."], ["Keep a reputation for honesty", "A reputation for honesty keeps customers coming back."]],
    [["Guard your health", "Success needs good health, so protect it."], ["Protect health first", "Good health is needed for success."]],
  ])("sees %j and %j", (a, b) => {
    expect(pair(a, b)).toBe(true);
    expect(pair(b, a)).toBe(true);
  });
  it.each<[[string, string], [string, string]]>([
    [["Avoid debt for things you consume", "Borrowing to eat or dress leaves nothing behind that can repay it."], ["Advertise without stopping", "People buy only after they have seen a notice many times."]],
    [["Learn your trade thoroughly", "Skill in one line of work is what customers pay for."], ["Choose the right location", "A good business in the wrong place fails."]],
    [["Read the newspapers", "News shows what others in your business are inventing."], ["Do not read your own praise", "Flattery makes a person careless."]],
  ])("does not mark %j and %j", (a, b) => {
    expect(pair(a, b)).toBe(false);
  });
  it("its limit, kept as a test: the same advice in different words is not seen", () => {
    expect(pair(["Avoid scattering your efforts", "Spreading energy over many ventures defeats each of them."], ["Focus on one business at a time", "Undivided attention is what makes an undertaking succeed."])).toBe(false);
  });
});

describe("the list of more ideas", () => {
  it("marks one that is like an idea in the book or an earlier one in the list, and leaves every idea in", async () => {
    rows.splice(0, rows.length,
      { id: "a", title: "Guard your health", core_claim: "Success needs good health, so protect it.", status: "active" },
      { id: "b", title: "Protect health first", core_claim: "Good health is needed for success.", status: "archived" },
      { id: "c", title: "Advertise without stopping", core_claim: "People buy after seeing a notice many times.", status: "archived" },
      { id: "d", title: "Never stop advertising", core_claim: "People buy after seeing your notice many times.", status: "archived" },
    );
    expect(await loadMoreIdeas("book")).toEqual({
      total: 3,
      ideas: [
        { id: "b", title: "Protect health first", like: "Guard your health" },
        { id: "c", title: "Advertise without stopping" },
        { id: "d", title: "Never stop advertising", like: "Advertise without stopping" },
      ],
    });
  });
});
