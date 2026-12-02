import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

const getAiPreferenceMock = vi.fn();
const setAiPreferenceMock = vi.fn(async (..._a: unknown[]) => ({ ok: true }));
vi.mock("../preferences", () => ({
  getAiPreference: (...a: unknown[]) => getAiPreferenceMock(...a),
  setAiPreference: (...a: unknown[]) => setAiPreferenceMock(...a),
}));
const resolveStoredUserKeyMock = vi.fn();
vi.mock("../resolve-key", () => ({ resolveStoredUserKey: (...a: unknown[]) => resolveStoredUserKeyMock(...a) }));

const { alignAiPreferenceWithKeys } = await import("../key-preference");

function client(rows: { provider: string }[] | null, error: unknown = null) {
  const chain: Record<string, unknown> = {};
  chain.select = () => chain;
  chain.eq = async () => ({ data: rows, error });
  return { from: () => chain } as unknown as SupabaseClient;
}

beforeEach(() => {
  getAiPreferenceMock.mockReset().mockResolvedValue({ ok: true, preference: { provider: "deepseek", modelTier: "cheap" } });
  setAiPreferenceMock.mockClear();
  resolveStoredUserKeyMock.mockReset().mockResolvedValue(null);
});

describe("alignAiPreferenceWithKeys", () => {
  it("someone with only an OpenAI key (default choice is DeepSeek) is moved to OpenAI, keeping their tier", async () => {
    getAiPreferenceMock.mockResolvedValue({ ok: true, preference: { provider: "deepseek", modelTier: "capable" } });
    await alignAiPreferenceWithKeys(client([{ provider: "openai" }]), "u1");
    expect(setAiPreferenceMock).toHaveBeenCalledWith(expect.anything(), "u1", { provider: "openai", modelTier: "capable" });
  });

  it("a choice that already has a key is never changed, even when other keys exist", async () => {
    resolveStoredUserKeyMock.mockResolvedValue("sk-some-key");
    await alignAiPreferenceWithKeys(client([{ provider: "openai" }, { provider: "deepseek" }]), "u1");
    expect(setAiPreferenceMock).not.toHaveBeenCalled();
  });

  it("after removing the chosen provider's key, another stored provider is used", async () => {
    getAiPreferenceMock.mockResolvedValue({ ok: true, preference: { provider: "anthropic", modelTier: "cheap" } });
    await alignAiPreferenceWithKeys(client([{ provider: "google" }]), "u1");
    expect(setAiPreferenceMock).toHaveBeenCalledWith(expect.anything(), "u1", { provider: "google", modelTier: "cheap" });
  });

  it("with no key left at all it changes nothing", async () => {
    await alignAiPreferenceWithKeys(client([]), "u1");
    expect(setAiPreferenceMock).not.toHaveBeenCalled();
  });

  it("when the current choice cannot be read, or the keys cannot be read, it changes nothing", async () => {
    getAiPreferenceMock.mockResolvedValue({ ok: false, reason: "down" });
    await alignAiPreferenceWithKeys(client([{ provider: "openai" }]), "u1");
    getAiPreferenceMock.mockResolvedValue({ ok: true, preference: { provider: "deepseek", modelTier: "cheap" } });
    await alignAiPreferenceWithKeys(client(null, { message: "down" }), "u1");
    expect(setAiPreferenceMock).not.toHaveBeenCalled();
  });

  it("ignores a stored provider name this app does not know, and never throws", async () => {
    await alignAiPreferenceWithKeys(client([{ provider: "mystery" }]), "u1");
    expect(setAiPreferenceMock).not.toHaveBeenCalled();
    getAiPreferenceMock.mockRejectedValue(new Error("boom"));
    await expect(alignAiPreferenceWithKeys(client([{ provider: "openai" }]), "u1")).resolves.toBeUndefined();
  });
});
