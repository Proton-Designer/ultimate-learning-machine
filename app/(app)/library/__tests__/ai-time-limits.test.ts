// @vitest-environment node
/**
 * Every AI call a page waits for has to end inside that page's own time limit (maxDuration), or the host cuts the action off after the person has paid.
 * The limits are read from what the real code hands to the AI call, and from the pages themselves; only the AI, the rows and the screens are stand-ins.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const asked: { timeoutMs?: number }[] = [];
vi.mock("@/lib/ai/gateway", () => ({
  gatewayChat: async (_client: unknown, _user: string, _feature: string, _messages: unknown, options: { timeoutMs?: number }) => {
    asked.push(options);
    return { ok: false };
  },
}));
vi.mock("@/lib/ai/embeddings", async (original) => ({
  ...(await original<typeof import("@/lib/ai/embeddings")>()),
  getUserEmbeddings: async (_c: unknown, _u: string, texts: string[]) => ({ status: "ok", provider: "openai", embeddings: texts.map(() => Array.from({ length: 384 }, (_, i) => (i === 0 ? 1 : 0))) }),
}));
vi.mock("@/lib/ai/preferences", () => ({ getAiPreference: async () => ({ ok: true, preference: { provider: "deepseek", modelTier: "cheap" } }) }));
vi.mock("@/lib/ai/resolve-key", () => ({ resolveStoredUserKey: async () => "sk-test-not-real" }));
vi.mock("@/lib/self-mastery/concepts/matches", () => ({ loadVerdicts: async () => ({ available: true, verdicts: new Map() }), saveAiVerdicts: async () => {} }));
const idea = (i: number) => ({ lessonId: `${i}`, bookId: `b${i}`, bookTitle: "B", title: `t${i}x`, claim: `c${i}x`, quote: "q", page: null, rank: i, vector: null, vectorModel: null });
vi.mock("@/lib/self-mastery/concepts/fetch-concepts", async (original) => ({
  ...(await original<typeof import("@/lib/self-mastery/concepts/fetch-concepts")>()),
  fetchConceptLibrary: async () => ({ lessons: [idea(1), idea(2)], truncated: false }),
}));
vi.mock("@/lib/self-mastery/stories/store", () => ({ loadStories: async () => ({ available: true, stories: new Map() }), saveStory: async () => {} }));
vi.mock("@/lib/self-mastery/podcast/store", () => ({
  loadPodcast: async () => ({ bookId: "b", bookTitle: "B", available: true, topics: [{ key: "book", title: "The whole book", lessons: [], parts: [], next: [{ id: "l", title: "t", active: true, sectionId: null }], partsLeft: 1 }] }),
  savePart: async () => {},
}));
vi.mock("@/components/self-mastery/podcast-view", () => ({ PodcastView: () => null, PodcastFailed: () => null }));
vi.mock("@/lib/self-mastery/own-context/store", () => ({
  loadExamples: async () => ({ available: true, examples: new Map() }),
  loadAbout: async () => ({ available: true, about: { role: "owner", businesses: "", goals: "" } }),
  saveExample: async () => {},
}));
// the pages are imported for their time limit only
vi.mock("@/components/self-mastery/book-detail-view", () => ({ BookDetailView: () => null }));
vi.mock("@/components/self-mastery/concept-map", () => ({ ConceptMapView: () => null }));
vi.mock("@/lib/supabase/auth", () => ({ requirePageUser: async () => ({ id: "u" }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));

import { REQUEST_TIMEOUT_MS } from "@/lib/ai/embeddings";
import { TIME_BUDGET_MS, runMatching } from "@/lib/self-mastery/concepts/run-matching";
import { makeExample } from "@/lib/self-mastery/own-context/example";
import { RUN_BUDGET_MS, writeScenarios } from "@/lib/self-mastery/scenarios";
import { makeStory } from "@/lib/self-mastery/stories/story";
import { makePart } from "@/lib/self-mastery/podcast/make";
import { maxDuration as podcastPage } from "../[bookId]/podcast/page";
import { maxDuration as bookPage } from "../[bookId]/page";
import { maxDuration as conceptsPage } from "../concepts/page";

/** What the page needs besides waiting for the AI: reading before the request and saving after it. */
const MARGIN_MS = 5_000;
const lesson = { id: "l", book_id: "b", title: "Spacing", core_claim: "Spreading study over days beats cramming.", mechanism: null, action_template: null, provenance_quote: "q" };
const database = {
  from: (table: string) => {
    const list = table === "lessons" ? [lesson] : [];
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "in", "is", "order", "limit", "range", "update"]) chain[m] = () => chain;
    chain.maybeSingle = async () => ({ data: table === "books" ? { id: "b" } : lesson, error: null });
    chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: list, error: null }).then(resolve);
    return chain;
  },
} as never;

function theOneLimit(): number {
  expect(asked).toHaveLength(1);
  const limit = asked[0]!.timeoutMs;
  expect(limit).toBeGreaterThan(0);
  return limit!;
}
const fits = (longestWaitMs: number, pageSeconds: number) => expect(longestWaitMs + MARGIN_MS).toBeLessThanOrEqual(pageSeconds * 1000);

beforeEach(() => {
  asked.length = 0;
});

describe("AI calls end inside their page's time limit", () => {
  it("the pages allow 60 s", () => {
    expect([bookPage, conceptsPage, podcastPage]).toEqual([60, 60, 60]);
  });
  it("a part of a podcast (podcast page)", async () => {
    await makePart(database, "u", "b", "book", ["l"]);
    fits(theOneLimit(), podcastPage);
  });
  it("a story (book page)", async () => {
    await makeStory(database, "u", "l");
    fits(theOneLimit(), bookPage);
  });
  it("an example (book page)", async () => {
    await makeExample(database, "u", "l");
    fits(theOneLimit(), bookPage);
  });
  it("a run of scenario questions: the last one may start when the run's time is almost up (book page)", async () => {
    await writeScenarios(database, "u", "b");
    fits(RUN_BUDGET_MS + theOneLimit(), bookPage);
  });
  it("a matching run: the last request, of either kind, may start when the run's time is almost up (concept map page)", async () => {
    await runMatching(database, "u");
    fits(TIME_BUDGET_MS + Math.max(theOneLimit(), REQUEST_TIMEOUT_MS), conceptsPage);
  });
});
