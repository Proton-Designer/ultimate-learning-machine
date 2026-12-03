// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LessonIdea } from "../build-concepts";

const getUserEmbeddings = vi.fn();
const gatewayChat = vi.fn();
const resolveStoredUserKey = vi.fn();
const getAiPreference = vi.fn();
const fetchConceptLibrary = vi.fn();
const loadVerdicts = vi.fn();
const saveAiVerdicts = vi.fn();
vi.mock("@/lib/ai/embeddings", () => ({ getUserEmbeddings: (...a: unknown[]) => getUserEmbeddings(...a), embeddingModelTag: (p: string) => `${p}:m`, EMBEDDING_DIMENSIONS: 384 }));
vi.mock("@/lib/ai/gateway", () => ({ gatewayChat: (...a: unknown[]) => gatewayChat(...a) }));
vi.mock("@/lib/ai/resolve-key", () => ({ resolveStoredUserKey: (...a: unknown[]) => resolveStoredUserKey(...a) }));
vi.mock("@/lib/ai/preferences", () => ({ getAiPreference: (...a: unknown[]) => getAiPreference(...a) }));
vi.mock("../fetch-concepts", async (orig) => ({ ...(await orig<typeof import("../fetch-concepts")>()), fetchConceptLibrary: (...a: unknown[]) => fetchConceptLibrary(...a) }));
vi.mock("../matches", () => ({ loadVerdicts: (...a: unknown[]) => loadVerdicts(...a), saveAiVerdicts: (...a: unknown[]) => saveAiVerdicts(...a) }));

import { FEATURE, MAX_VECTORS_PER_RUN, TIME_BUDGET_MS, VECTORS_PER_REQUEST, planMatching, runMatching } from "../run-matching";
import { MAX_PAIRS_PER_RUN, PAIRS_PER_REQUEST } from "../ask";
import { COULD_NOT_READ } from "@/lib/ai/not-sent";

const SIZE = 384;
const same = Array.from({ length: SIZE }, (_, i) => (i === 0 ? 1 : 0));
const idea = (id: string, book: string, extra: Partial<LessonIdea> = {}): LessonIdea => ({ lessonId: id, bookId: book, bookTitle: "B", title: `t${id}x`, claim: `c${id}x`, quote: "q", page: 1, rank: 0, vector: null, vectorModel: null, ...extra });
const two = () => [idea("1", "a"), idea("2", "b")];
const updates: { id: unknown; user: unknown; values: Record<string, unknown> }[] = [];
let updateError: unknown = null;
const client = {
  from: () => ({
    update: (values: Record<string, unknown>) => {
      const row = { id: null as unknown, user: null as unknown, values };
      const b = {
        eq(col: string, v: unknown) {
          if (col === "id") row.id = v;
          if (col === "user_id") row.user = v;
          return b;
        },
        then(resolve: (r: unknown) => void) {
          updates.push(row);
          resolve({ error: updateError });
        },
      };
      return b;
    },
  }),
} as never;
const yes = (n: number) => ({ ok: true, content: JSON.stringify({ answers: Array.from({ length: n }, (_, i) => ({ pair: i + 1, same: true })) }) });

beforeEach(() => {
  vi.clearAllMocks();
  updates.length = 0;
  updateError = null;
  fetchConceptLibrary.mockImplementation(async () => ({ lessons: two(), truncated: false }));
  loadVerdicts.mockResolvedValue({ available: true, verdicts: new Map() });
  resolveStoredUserKey.mockResolvedValue("key");
  getAiPreference.mockResolvedValue({ ok: true, preference: { provider: "deepseek", modelTier: "capable" } });
  getUserEmbeddings.mockImplementation(async (_c: unknown, _u: unknown, texts: string[]) => ({ status: "ok", provider: "openai", embeddings: texts.map(() => same) }));
  gatewayChat.mockResolvedValue(yes(1));
  saveAiVerdicts.mockResolvedValue(undefined);
});
const noCalls = () => {
  expect(getUserEmbeddings).not.toHaveBeenCalled();
  expect(gatewayChat).not.toHaveBeenCalled();
};

describe("what stops a run before anything is sent", () => {
  it.each([
    ["one_book", () => fetchConceptLibrary.mockResolvedValue({ lessons: [idea("1", "a"), idea("2", "a")], truncated: false })],
    ["not_set_up", () => loadVerdicts.mockResolvedValue({ available: false, verdicts: new Map() })],
    ["no_embeddings_key", () => resolveStoredUserKey.mockImplementation(async (_c: unknown, _u: unknown, p: string) => (p === "deepseek" ? "key" : null))],
    ["no_key", () => resolveStoredUserKey.mockImplementation(async (_c: unknown, _u: unknown, p: string) => (p === "openai" ? "key" : null))],
    ["no_key", () => getAiPreference.mockResolvedValue({ ok: false, reason: "x" })],
  ])("%s", async (blocker, arrange) => {
    arrange();
    expect(await planMatching(client, "u")).toEqual({ ready: false, blocker });
    expect(await runMatching(client, "u")).toEqual({ status: "blocked", blocker });
    noCalls();
    expect(updates).toEqual([]);
  });
});

describe("the plan said before starting", () => {
  it("counts the lessons without a usable vector (none, or another model) and the requests, without calling anyone", async () => {
    fetchConceptLibrary.mockResolvedValue({ lessons: [idea("1", "a"), idea("2", "b", { vector: same, vectorModel: "google:m" }), idea("3", "b", { vector: same, vectorModel: "openai:m" })], truncated: false });
    expect(await planMatching(client, "u")).toEqual({ ready: true, lessonsWithoutVector: 2, vectorRequests: 1, questionRequests: MAX_PAIRS_PER_RUN / PAIRS_PER_REQUEST });
    noCalls();
  });
  it("never promises more vector requests than one run makes", async () => {
    fetchConceptLibrary.mockResolvedValue({ lessons: Array.from({ length: MAX_VECTORS_PER_RUN + 200 }, (_, i) => idea(`${i}`, i % 2 ? "a" : "b")), truncated: false });
    expect(await planMatching(client, "u")).toMatchObject({ vectorRequests: Math.ceil(MAX_VECTORS_PER_RUN / VECTORS_PER_REQUEST) });
  });
});

describe("a run", () => {
  it("fills missing vectors on the person's own lessons, asks the cheap model about the close pair, saves the answer", async () => {
    const out = await runMatching(client, "u");
    expect(out).toEqual({ status: "done", message: null, vectorsAdded: 2, asked: 1, matched: 1, more: false });
    expect(getUserEmbeddings).toHaveBeenCalledWith(client, "u", ["c1x", "c2x"]);
    expect(updates.map((u) => [u.id, u.user, u.values.embedding_model])).toEqual([["1", "u", "openai:m"], ["2", "u", "openai:m"]]);
    const [, user, feature, messages, options] = gatewayChat.mock.calls[0]!;
    expect([user, feature]).toEqual(["u", FEATURE]);
    expect(messages.map((m: { role: string }) => m.role)).toEqual(["system", "user"]);
    expect(options).toMatchObject({ tier: "cheap", json: true, temperature: 0 });
    expect(saveAiVerdicts).toHaveBeenCalledWith(client, "u", null, [{ a: "1", b: "2", same: true }]);
  });
  it("embeds the title when a lesson has no sentence", async () => {
    fetchConceptLibrary.mockResolvedValue({ lessons: [idea("1", "a", { claim: "" }), idea("2", "b")], truncated: false });
    await runMatching(client, "u");
    expect(getUserEmbeddings.mock.calls[0]![2]).toEqual(["t1x", "c2x"]);
  });
  it("at most the fixed number of vectors and pairs, and says there is more", async () => {
    fetchConceptLibrary.mockResolvedValue({ lessons: Array.from({ length: MAX_VECTORS_PER_RUN + 10 }, (_, i) => idea(`${i}`, i % 2 ? "a" : "b")), truncated: false });
    gatewayChat.mockResolvedValue(yes(PAIRS_PER_REQUEST));
    const out = await runMatching(client, "u");
    expect(out).toMatchObject({ status: "done", vectorsAdded: MAX_VECTORS_PER_RUN, asked: MAX_PAIRS_PER_RUN, more: true });
    expect(getUserEmbeddings.mock.calls.every((c) => (c[2] as string[]).length <= VECTORS_PER_REQUEST)).toBe(true);
    expect(VECTORS_PER_REQUEST).toBe(20); // small groups: one large request may be refused by the embeddings service
    expect(getUserEmbeddings).toHaveBeenCalledTimes(MAX_VECTORS_PER_RUN / VECTORS_PER_REQUEST);
    expect(gatewayChat).toHaveBeenCalledTimes(MAX_PAIRS_PER_RUN / PAIRS_PER_REQUEST);
  });
  it("more close pairs than one run asks: says there is more, even when every vector was there already", async () => {
    fetchConceptLibrary.mockResolvedValue({ lessons: [idea("x", "a", { vector: same, vectorModel: "openai:m" }), ...Array.from({ length: MAX_PAIRS_PER_RUN + 1 }, (_, i) => idea(`${i}`, "b", { vector: same, vectorModel: "openai:m" }))], truncated: false });
    gatewayChat.mockResolvedValue(yes(PAIRS_PER_REQUEST));
    expect(await runMatching(client, "u")).toMatchObject({ status: "done", vectorsAdded: 0, asked: MAX_PAIRS_PER_RUN, more: true });
  });
  it("the budget on the vectors: stops, says so, asks nothing", async () => {
    getUserEmbeddings.mockResolvedValue({ status: "unavailable", message: "You've reached your AI budget this month ($5.00 of $5.00 spent)." });
    expect(await runMatching(client, "u")).toMatchObject({ status: "limit", asked: 0, matched: 0, message: expect.stringMatching(/budget/) });
    expect(gatewayChat).not.toHaveBeenCalled();
  });
  it.each([
    ["an embeddings provider problem", () => getUserEmbeddings.mockResolvedValue({ status: "unavailable", message: "OpenAI didn't respond in time." }), "failed"],
    ["a vector of the wrong size", () => getUserEmbeddings.mockResolvedValue({ status: "ok", provider: "openai", embeddings: [[1], [1]] }), "failed"],
    ["a refused vector write", () => (updateError = { message: "no" }), "failed"],
    ["the monthly cap on the question", () => gatewayChat.mockResolvedValue({ ok: false, monthlyCapBlocked: true, message: "cap" }), "limit"],
    ["no answer from the AI", () => gatewayChat.mockResolvedValue({ ok: false, message: "raw provider text", attempts: 1 }), "failed"],
    ["an unreadable answer", () => gatewayChat.mockResolvedValue({ ok: true, content: "sure!" }), "failed"],
    ["an empty answer", () => gatewayChat.mockResolvedValue({ ok: true }), "failed"],
    ["a save that fails", () => saveAiVerdicts.mockRejectedValue(new Error("db words")), "failed"],
  ])("%s: %s", async (_label, arrange, status) => {
    arrange();
    const out = await runMatching(client, "u");
    expect(out).toMatchObject({ status, matched: 0 });
    expect(JSON.stringify(out)).not.toMatch(/raw provider text|db words/);
  });
  it("what was saved before a later failure is counted as kept", async () => {
    fetchConceptLibrary.mockResolvedValue({ lessons: Array.from({ length: 8 }, (_, i) => idea(`${i}`, i % 2 ? "a" : "b")), truncated: false });
    gatewayChat.mockResolvedValueOnce(yes(PAIRS_PER_REQUEST)).mockResolvedValue({ ok: false, message: "x", attempts: 1 });
    expect(await runMatching(client, "u")).toMatchObject({ status: "failed", message: "Your AI provider didn't answer.", asked: PAIRS_PER_REQUEST, matched: PAIRS_PER_REQUEST, more: true });
  });
  it("a request that was never sent is said as that, and earlier answers stay counted", async () => {
    fetchConceptLibrary.mockResolvedValue({ lessons: Array.from({ length: 8 }, (_, i) => idea(`${i}`, i % 2 ? "a" : "b")), truncated: false });
    gatewayChat.mockResolvedValueOnce(yes(PAIRS_PER_REQUEST)).mockResolvedValue({ ok: false, message: "Couldn't read your AI preference: db words" });
    expect(await runMatching(client, "u")).toMatchObject({ status: "failed", message: `${COULD_NOT_READ}, so a request wasn't sent to your AI.`, asked: PAIRS_PER_REQUEST });
  });
  it("a pair the answer skips is not saved and counts as more to do", async () => {
    gatewayChat.mockResolvedValue({ ok: true, content: '{"answers":[]}' });
    expect(await runMatching(client, "u")).toMatchObject({ status: "done", asked: 0, matched: 0, more: true });
  });
  it("starts no new request after the time budget", async () => {
    fetchConceptLibrary.mockResolvedValue({ lessons: Array.from({ length: 8 }, (_, i) => idea(`${i}`, i % 2 ? "a" : "b", { vector: same, vectorModel: "openai:m" })), truncated: false });
    gatewayChat.mockResolvedValue(yes(PAIRS_PER_REQUEST));
    let t = 0;
    const out = await runMatching(client, "u", () => {
      t += TIME_BUDGET_MS * 0.6;
      return t;
    });
    expect(gatewayChat).toHaveBeenCalledTimes(1);
    expect(out).toMatchObject({ status: "done", more: true });
  });
  it("a key removed during the run is said as such", async () => {
    gatewayChat.mockResolvedValue({ ok: false, noKey: true, message: "x" });
    expect(await runMatching(client, "u")).toEqual({ status: "blocked", blocker: "no_key" });
  });
});
