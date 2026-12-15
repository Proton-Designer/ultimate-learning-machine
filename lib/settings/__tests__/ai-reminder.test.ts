import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const setAiPreference = vi.fn(async () => ({ ok: true }));
const getAiPreference = vi.fn(async () => ({ ok: true, preference: { provider: "openai", modelTier: "cheap" } }));
vi.mock("@/lib/ai/preferences", () => ({ setAiPreference: (...a: unknown[]) => setAiPreference(...(a as [])), getAiPreference: (...a: unknown[]) => getAiPreference(...(a as [])) }));

const { saveAiSettingsCore, saveReminderTimeCore, loadAiReminder } = await import("../ai-reminder");

/** A tiny fake of the query builder: each table answers what the test says, and records updates. */
function fake(tables: Record<string, { data?: unknown; error?: unknown }>, updates: Record<string, unknown>[] = []) {
  return {
    from(table: string) {
      const answer = tables[table] ?? { data: null, error: null };
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        maybeSingle: async () => answer,
        upsert: async () => ({ error: null }),
        update: (row: Record<string, unknown>) => {
          updates.push({ table, ...row });
          return { eq: async () => ({ error: (answer as { updateError?: unknown }).updateError ?? null }) };
        },
        then: (resolve: (v: unknown) => void) => resolve(answer),
      };
      return chain;
    },
  } as never;
}

describe("saveAiSettingsCore", () => {
  it("saves the cap and the preference when the provider has a key", async () => {
    const updates: Record<string, unknown>[] = [];
    const out = await saveAiSettingsCore(fake({ user_api_keys: { data: [{ provider: "openai" }], error: null } }, updates), "u1", { capUsd: 15, provider: "openai", modelTier: "capable" });
    expect(out).toEqual({ ok: true });
    expect(updates).toContainEqual({ table: "profiles", ai_monthly_spend_cap_usd: 15 });
    expect(setAiPreference).toHaveBeenCalledWith(expect.anything(), "u1", { provider: "openai", modelTier: "capable" });
  });
  it("refuses a provider without a key, and bad input, in plain words", async () => {
    setAiPreference.mockClear();
    expect(await saveAiSettingsCore(fake({ user_api_keys: { data: [{ provider: "openai" }], error: null } }), "u1", { capUsd: 15, provider: "anthropic", modelTier: "cheap" })).toEqual({ ok: false, message: expect.stringMatching(/Claude key/) });
    expect(await saveAiSettingsCore(fake({}), "u1", { capUsd: 500, provider: "openai", modelTier: "cheap" })).toEqual({ ok: false, message: expect.stringMatching(/between/) });
    expect(setAiPreference).not.toHaveBeenCalled();
  });
});

describe("saveReminderTimeCore", () => {
  it("stores HH:MM:00", async () => {
    const updates: Record<string, unknown>[] = [];
    expect(await saveReminderTimeCore(fake({}, updates), "u1", "07:30")).toEqual({ ok: true });
    expect(updates).toContainEqual({ table: "user_settings", notification_time: "07:30:00" });
  });
  it("refuses a bad time without writing", async () => {
    const updates: Record<string, unknown>[] = [];
    expect((await saveReminderTimeCore(fake({}, updates), "u1", "25:00")).ok).toBe(false);
    expect(updates).toEqual([]);
  });
});

describe("loadAiReminder", () => {
  it("falls back to the $10 cap and 19:00 and lists only connected providers", async () => {
    const state = await loadAiReminder(fake({ profiles: { data: null, error: null }, user_settings: { data: null, error: null }, user_api_keys: { data: [{ provider: "openai" }, { provider: "bogus" }], error: null } }), "u1");
    expect(state.capUsd).toBe(10);
    expect(state.reminderTime).toBe("19:00");
    expect(state.connected).toEqual(["openai"]);
    expect(state.provider).toBe("openai");
  });
});
