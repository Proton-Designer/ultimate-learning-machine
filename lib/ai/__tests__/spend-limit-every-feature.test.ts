import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FakeUsageStore } from "./fake-usage-store";

/**
 * The monthly spend limit applies to EVERY AI call the learning screens make: explain it back, answer feedback and
 * search by meaning. Each runs here for real, through the real gateway or embedding gate, against a person who has
 * already spent more than their limit this month. The provider's network call must never happen. A control run with
 * room under the limit shows the same calls DO reach the provider, so the refusals are about the limit and nothing else.
 */

const store = new FakeUsageStore();
vi.mock("@/lib/ai/usage-log", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/ai/usage-log")>()),
  getDefaultUsageStore: () => store,
  recordUsage: async (entry: import("@/lib/ai/usage-log").UsageLogEntry) => store.record(entry),
}));
vi.mock("@/lib/agent-jobs/route", () => ({ routeAiRequest: async () => "inline" }));
let supabase: SupabaseClient;
vi.mock("@/lib/supabase/auth", () => ({ requireUser: async () => ({ supabase, userId: "user-1" }) }));

const SECRET = "b".repeat(48);
let capUsd = 0.01;

/** Just enough of the query builder for the tables these features read: every filter is accepted, rows come from `tables`. */
function fakeSupabase(tables: Record<string, unknown>): SupabaseClient {
  return {
    from: (table: string) => {
      const row = tables[table] ?? null;
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "eq", "ilike", "order", "limit"]) chain[m] = () => chain;
      // some callers chain the typed helper `.returns()` after `.maybeSingle()`
      chain.maybeSingle = () => Object.assign(Promise.resolve({ data: row, error: null }), { returns: () => Promise.resolve({ data: row, error: null }) });
      chain.returns = () => Promise.resolve({ data: row, error: null });
      chain.then = (resolve: (v: { data: unknown; error: unknown }) => void) => resolve({ data: row === null ? [] : [row], error: null });
      return chain;
    },
    rpc: async () => ({ data: [], error: null }),
  } as unknown as SupabaseClient;
}

const fetchMock = vi.fn();

beforeEach(async () => {
  process.env.API_KEY_ENCRYPTION_SECRET = SECRET;
  const { encryptSecret } = await import("@/lib/ai/encryption");
  capUsd = 0.01;
  store.entries = [];
  // already $5 spent this month, against a limit of one cent
  store.seed(
    { userId: "user-1", feature: "earlier", provider: "deepseek", model: "m", keySource: "user", promptText: "x", tokens: { promptTokens: 1, cachedPromptTokens: 0, completionTokens: 1, reasoningTokens: 0 }, costUsd: 5, succeeded: true, retryCount: 0 },
    new Date(),
  );
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => ({
    status: 200,
    ok: true,
    json: async () => ({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 5, completion_tokens: 2 }, data: [{ embedding: [0.1, 0.2] }] }),
  }));
  vi.stubGlobal("fetch", fetchMock);
  const profiles = () => ({ timezone: "UTC", ai_monthly_spend_cap_usd: capUsd });
  supabase = {
    ...fakeSupabase({}),
    from: (table: string) => {
      const rows: Record<string, unknown> = {
        profiles: profiles(),
        user_api_keys: { encrypted_key: encryptSecret("sk-the-persons-own-key-1234567890") },
        cards: { prompt: "What is X?", answer: "Y" },
        lessons: { title: "T", core_claim: null, mechanism: null, action_template: null, provenance_quote: "q" },
      };
      return fakeSupabase(rows).from(table);
    },
    rpc: async () => ({ data: [], error: null }),
  } as unknown as SupabaseClient;
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.API_KEY_ENCRYPTION_SECRET;
});

describe("past the monthly spend limit, no AI call leaves the app", () => {
  it("explain it back is refused with the limit message and never reaches the provider", async () => {
    const { evaluateTeachBack } = await import("@/lib/self-mastery/teach-back");
    const result = await evaluateTeachBack(supabase, "user-1", "lesson-1", "My own explanation of the lesson, in my words.");
    expect(result).toEqual({ status: "limit" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("answer feedback comes back empty (the normal 'no feedback' answer) and never reaches the provider", async () => {
    const { getAnswerFeedback } = await import("@/app/(app)/personal/answer-feedback-actions");
    expect(await getAnswerFeedback("card-1", "my attempt")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("search by meaning says it is unavailable with the budget message, and never reaches the provider", async () => {
    const { searchLibrary } = await import("@/lib/self-mastery/semantic-search");
    const result = await searchLibrary(supabase, "user-1", "habit formation");
    expect(result.mode).toBe("unavailable");
    if (result.mode === "unavailable") expect(result.message).toMatch(/reached your AI budget/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("control: with room under the limit the same calls do reach the provider", () => {
  beforeEach(() => {
    capUsd = 1000;
  });

  it("explain it back calls the provider", async () => {
    const { evaluateTeachBack } = await import("@/lib/self-mastery/teach-back");
    await evaluateTeachBack(supabase, "user-1", "lesson-1", "My own explanation of the lesson, in my words.");
    expect(fetchMock).toHaveBeenCalled();
  });

  it("answer feedback calls the provider", async () => {
    const { getAnswerFeedback } = await import("@/app/(app)/personal/answer-feedback-actions");
    await getAnswerFeedback("card-1", "my attempt");
    expect(fetchMock).toHaveBeenCalled();
  });

  it("search by meaning calls the provider", async () => {
    const { searchLibrary } = await import("@/lib/self-mastery/semantic-search");
    await searchLibrary(supabase, "user-1", "habit formation");
    expect(fetchMock).toHaveBeenCalled();
  });
});
