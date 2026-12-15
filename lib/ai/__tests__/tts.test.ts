import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FakeUsageStore } from "./fake-usage-store";

const storedKey = vi.fn<(...a: unknown[]) => Promise<string | null>>();
vi.mock("../resolve-key", () => ({ resolveStoredUserKey: (...a: unknown[]) => storedKey(...a) }));
const capContext = vi.fn();
vi.mock("../monthly-spend-cap", async (importActual) => ({
  ...(await importActual<typeof import("../monthly-spend-cap")>()),
  resolveMonthlySpendCapContext: () => capContext(),
}));

import { synthesizeSpeech } from "../tts";
import { estimateTtsCostUsd, TTS_MAX_CHARS, TTS_MODEL, TTS_USD_PER_CHAR } from "../tts-pricing";

const db = {} as SupabaseClient;
let store: FakeUsageStore;
const audio = () => new ReadableStream<Uint8Array>({ start: (c) => (c.enqueue(new Uint8Array([1, 2, 3])), c.close()) });
const fetchOk = vi.fn(async () => new Response(audio(), { status: 200, headers: { "content-type": "audio/mpeg" } }));

beforeEach(() => {
  store = new FakeUsageStore();
  storedKey.mockReset().mockResolvedValue("sk-test");
  capContext.mockReset().mockResolvedValue({ ok: true, timezone: "UTC", capUsd: 10 });
  fetchOk.mockClear();
});

describe("TTS pricing", () => {
  it("counts every character at the catalog rate", () => {
    expect(estimateTtsCostUsd("x".repeat(1000))).toBeCloseTo(1000 * TTS_USD_PER_CHAR, 10);
    expect(TTS_USD_PER_CHAR).toBeGreaterThan(15 / 1_000_000); // never below tts-1's flat rate
  });
});

describe("synthesizeSpeech", () => {
  it("no OpenAI key: no_key, nothing fetched or logged", async () => {
    storedKey.mockResolvedValue(null);
    const out = await synthesizeSpeech(db, "u1", "Hello.", "nova", { store, fetchImpl: fetchOk });
    expect(out.status).toBe("no_key");
    expect(fetchOk).not.toHaveBeenCalled();
    expect(store.entries).toHaveLength(0);
  });

  it("reads with the person's key, sends the model and voice, and logs the cost under feature tts", async () => {
    const out = await synthesizeSpeech(db, "u1", "Hello there.", "onyx", { store, fetchImpl: fetchOk });
    expect(out.status).toBe("ok");
    const [url, init] = fetchOk.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.openai.com/v1/audio/speech");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk-test");
    expect(JSON.parse(init.body as string)).toMatchObject({ model: TTS_MODEL, voice: "onyx", input: "Hello there." });
    expect(store.entries).toHaveLength(1);
    expect(store.entries[0]).toMatchObject({ userId: "u1", feature: "tts", provider: "openai", keySource: "user" });
    expect(store.entries[0]!.costUsd).toBeCloseTo(estimateTtsCostUsd("Hello there."), 10);
  });

  it("over the monthly cap: refused before any call, in plain words", async () => {
    store.seed({ userId: "u1", feature: "earlier", provider: "deepseek", model: "m", keySource: "user", promptText: "x", tokens: { promptTokens: 1, cachedPromptTokens: 0, completionTokens: 1, reasoningTokens: 0 }, costUsd: 10, succeeded: true, retryCount: 0 }, new Date());
    const out = await synthesizeSpeech(db, "u1", "Hello.", "nova", { store, fetchImpl: fetchOk });
    expect(out.status).toBe("cap");
    if (out.status === "cap") expect(out.message).toMatch(/budget/);
    expect(fetchOk).not.toHaveBeenCalled();
  });

  it("an unreadable cap fails closed", async () => {
    capContext.mockResolvedValue({ ok: false, reason: "db down" });
    expect((await synthesizeSpeech(db, "u1", "Hello.", "nova", { store, fetchImpl: fetchOk })).status).toBe("cap");
    expect(fetchOk).not.toHaveBeenCalled();
  });

  it("too long text is refused without a call", async () => {
    expect((await synthesizeSpeech(db, "u1", "x".repeat(TTS_MAX_CHARS + 1), "nova", { store, fetchImpl: fetchOk })).status).toBe("too_long");
    expect(storedKey).not.toHaveBeenCalled();
  });

  it("a rejected key, a provider error or a network failure are named failures, never throws, nothing logged", async () => {
    const r401 = vi.fn(async () => new Response("{}", { status: 401 }));
    const out401 = await synthesizeSpeech(db, "u1", "Hi.", "nova", { store, fetchImpl: r401 });
    expect(out401).toMatchObject({ status: "failed", message: expect.stringMatching(/key/) });
    const r500 = vi.fn(async () => new Response("{}", { status: 500 }));
    expect((await synthesizeSpeech(db, "u1", "Hi.", "nova", { store, fetchImpl: r500 })).status).toBe("failed");
    const boom = vi.fn(async () => {
      throw new Error("offline");
    });
    expect((await synthesizeSpeech(db, "u1", "Hi.", "nova", { store, fetchImpl: boom as unknown as typeof fetch })).status).toBe("failed");
    expect(store.entries).toHaveLength(0);
  });
});
