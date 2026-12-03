// @vitest-environment node
/**
 * The number of requests the screen says ("N requests to compare meanings, then up to 6 questions"), counted at the network: the real gateway, its retry,
 * the real provider adapters and the real embeddings code run; only the person's rows and the network itself are made up.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LessonIdea } from "../build-concepts";

const fetchConceptLibrary = vi.fn();
const getAiPreference = vi.fn();
vi.mock("../fetch-concepts", async (original) => ({ ...(await original<typeof import("../fetch-concepts")>()), fetchConceptLibrary: (...a: unknown[]) => fetchConceptLibrary(...a) }));
vi.mock("../matches", () => ({ loadVerdicts: async () => ({ available: true, verdicts: new Map() }), saveAiVerdicts: async () => {} }));
vi.mock("@/lib/ai/preferences", () => ({ getAiPreference: (...a: unknown[]) => getAiPreference(...a) }));
vi.mock("@/lib/ai/resolve-key", () => ({ resolveStoredUserKey: async () => "sk-test-not-real", resolveApiKeyWithSource: async () => ({ key: "sk-test-not-real", source: "user" }) }));
vi.mock("@/lib/ai/monthly-spend-cap", () => ({ checkMonthlySpendCap: async () => ({ allowed: true }) }));
vi.mock("@/lib/ai/embeddings-spend", () => ({ checkEmbeddingSpendCap: async () => ({ allowed: true }) }));
vi.mock("@/lib/ai/usage-log", () => ({ recordUsage: async () => {}, getDefaultUsageStore: () => ({}) }));

import { MAX_PAIRS_PER_RUN, PAIRS_PER_REQUEST } from "../ask";
import { TIME_BUDGET_MS, VECTORS_PER_REQUEST, planMatching, runMatching } from "../run-matching";

const same = Array.from({ length: 384 }, (_, i) => (i === 0 ? 1 : 0));
const idea = (i: number): LessonIdea => ({ lessonId: `${i}`, bookId: i === 0 ? "a" : "b", bookTitle: "B", title: `t${i}x`, claim: `c${i}x`, quote: "q", page: null, rank: i, vector: null, vectorModel: null });
/** One lesson against more close ones in another book than one run asks about. */
const lessons = Array.from({ length: MAX_PAIRS_PER_RUN + 5 }, (_, i) => idea(i));
const client = { from: () => ({ update: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }) }) } as never;

const calls: { vectors: number; questions: number } = { vectors: 0, questions: 0 };
type Failure = "429" | "500" | "503" | "network" | "silent" | "none";
let questionFailure: Failure = "none";
let vectorFailure: Failure = "none";

function fail(kind: Failure): Promise<Response> {
  if (kind === "network") return Promise.reject(new TypeError("fetch failed"));
  if (kind === "silent") return Promise.reject(Object.assign(new Error("This operation was aborted"), { name: "AbortError" }));
  return Promise.resolve(new Response(JSON.stringify({ error: { message: "busy", type: "x" } }), { status: Number(kind), headers: { "content-type": "application/json" } }));
}
const json = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } }));

beforeEach(() => {
  calls.vectors = 0;
  calls.questions = 0;
  questionFailure = "none";
  vectorFailure = "none";
  fetchConceptLibrary.mockImplementation(async () => ({ lessons: lessons.map((l) => ({ ...l })), truncated: false }));
  vi.stubGlobal("fetch", async (input: unknown, init?: { body?: unknown }) => {
    const url = String(input instanceof Request ? input.url : input);
    if (/embeddings/.test(url)) {
      calls.vectors += 1;
      if (vectorFailure !== "none") return fail(vectorFailure);
      const n = (JSON.parse(String(init!.body)) as { input: string[] }).input.length;
      return json({ data: Array.from({ length: n }, (_, index) => ({ index, embedding: same })), usage: { prompt_tokens: 1 } });
    }
    calls.questions += 1;
    if (questionFailure !== "none") return fail(questionFailure);
    const answers = JSON.stringify({ answers: Array.from({ length: PAIRS_PER_REQUEST }, (_, i) => ({ pair: i + 1, same: false })) });
    return json({
      id: "x",
      object: "chat.completion",
      model: "m",
      // each provider's own answer shape, in one body
      choices: [{ index: 0, message: { role: "assistant", content: answers }, finish_reason: "stop" }],
      type: "message",
      role: "assistant",
      content: [{ type: "text", text: answers }],
      stop_reason: "end_turn",
      candidates: [{ content: { role: "model", parts: [{ text: answers }] }, finishReason: "STOP", index: 0 }],
      usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2, input_tokens: 1, output_tokens: 1 },
    });
  });
});
afterEach(() => vi.unstubAllGlobals());

describe.each(["deepseek", "openai", "anthropic", "google"] as const)("requests sent to %s", (provider) => {
  beforeEach(() => getAiPreference.mockResolvedValue({ ok: true, preference: { provider, modelTier: "cheap" } }));

  it("answering: exactly the numbers said on the screen", async () => {
    const plan = await planMatching(client, "u");
    expect(plan).toMatchObject({ ready: true, vectorRequests: Math.ceil(lessons.length / VECTORS_PER_REQUEST), questionRequests: MAX_PAIRS_PER_RUN / PAIRS_PER_REQUEST });
    expect(calls).toEqual({ vectors: 0, questions: 0 });
    await runMatching(client, "u");
    expect(calls).toEqual({ vectors: Math.ceil(lessons.length / VECTORS_PER_REQUEST), questions: MAX_PAIRS_PER_RUN / PAIRS_PER_REQUEST });
  });
  it.each(["429", "500", "503", "network", "silent"] as const)("questions failing (%s): one try, then it stops", async (kind) => {
    questionFailure = kind;
    expect(await runMatching(client, "u")).toMatchObject({ status: "failed" });
    expect(calls.questions).toBe(1);
  });
});

describe("the vector requests", () => {
  beforeEach(() => getAiPreference.mockResolvedValue({ ok: true, preference: { provider: "deepseek", modelTier: "cheap" } }));
  it.each(["429", "500", "503", "network", "silent"] as const)("failing (%s): one try, and no question is sent", async (kind) => {
    vectorFailure = kind;
    expect(await runMatching(client, "u")).toMatchObject({ status: "failed" });
    expect(calls).toEqual({ vectors: 1, questions: 0 });
  });
});

describe("one press fits in the page's time", () => {
  it("no request starts so late that its own time limit runs past 60 s", () => {
    expect(TIME_BUDGET_MS + 30_000).toBeLessThan(60_000); // 30 s: the longest limit of one request (embeddings)
  });
});
