// "Look for disagreement" when there is nothing to look at: what it says depends on whether something was looked at before.
import { describe, expect, it, vi } from "vitest";

const loadPairs = vi.fn();
const findLessons = vi.fn(async () => new Map());
vi.mock("@/lib/self-mastery/concepts/fetch-concepts", () => ({ fetchConceptLibrary: async () => ({ lessons: [] }) }));
vi.mock("@/lib/self-mastery/concepts/matches", () => ({ loadVerdicts: async () => ({ verdicts: [] }) }));
vi.mock("@/lib/self-mastery/compare/compare", () => ({ findLessons: () => findLessons() }));
vi.mock("../store", () => ({ loadPairs: () => loadPairs(), claimSearch: vi.fn(), releaseSearch: vi.fn(), savePairs: vi.fn() }));
vi.mock("../print", () => ({ printOf: () => "p", sideOf: () => ({}) }));
vi.mock("@/lib/ai/gateway", () => ({ gatewayChat: vi.fn() }));
import { WORDS, findDisagreement } from "../search";
import { ASK_WORDS } from "@/components/self-mastery/pair-clash";

vi.mock("@/app/(app)/library/concepts/pair-actions", () => ({ lookForDisagreement: vi.fn() }));

describe("nothing close enough to look at", () => {
  it("the first time, it doesn't say 'further'", async () => {
    loadPairs.mockResolvedValue({ available: true, pairs: [] });
    expect(await findDisagreement({} as never, "me")).toEqual({ status: "failed", message: "No pair of ideas from different books looked close enough in topic. Nothing was sent." });
  });
  it("after a pair was answered, it says no further one", async () => {
    loadPairs.mockResolvedValue({ available: true, pairs: [{ a: "1", b: "2", printA: "p", printB: "p", verdict: "agree", comparedAt: "2026-12-01" }] });
    findLessons.mockResolvedValue(new Map([["1", { lessonId: "1", bookId: "x" }], ["2", { lessonId: "2", bookId: "y" }]]) as never);
    expect(await findDisagreement({} as never, "me")).toEqual({ status: "failed", message: WORDS.no_more });
    expect(WORDS.no_more).toContain("No further pair");
  });
  it("the screen says what matching goes by without an OpenAI or Google key", () => {
    expect(ASK_WORDS).toContain("Without an OpenAI or Google key, newly added ideas are matched by the words they share only");
  });
});
