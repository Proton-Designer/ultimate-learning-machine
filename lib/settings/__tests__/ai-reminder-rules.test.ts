import { describe, expect, it } from "vitest";
import { validateAiSettings, validateReminderTime } from "../ai-reminder-rules";

describe("validateAiSettings", () => {
  it("accepts a cap in range with a known provider and tier", () => {
    expect(validateAiSettings({ capUsd: 10, provider: "openai", modelTier: "cheap" })).toBeNull();
    expect(validateAiSettings({ capUsd: 12.5, provider: "anthropic", modelTier: "capable" })).toBeNull();
  });
  it("refuses caps out of range, fractions of a cent, unknown providers and tiers", () => {
    expect(validateAiSettings({ capUsd: 0, provider: "openai", modelTier: "cheap" })).toMatch(/between/);
    expect(validateAiSettings({ capUsd: 101, provider: "openai", modelTier: "cheap" })).toMatch(/between/);
    expect(validateAiSettings({ capUsd: Number.NaN, provider: "openai", modelTier: "cheap" })).toMatch(/between/);
    expect(validateAiSettings({ capUsd: 10.001, provider: "openai", modelTier: "cheap" })).toMatch(/cents/);
    expect(validateAiSettings({ capUsd: 10, provider: "nope", modelTier: "cheap" })).toMatch(/provider/);
    expect(validateAiSettings({ capUsd: 10, provider: "openai", modelTier: "huge" })).toMatch(/model/);
    expect(validateAiSettings(null)).toMatch(/missing/);
  });
});

describe("validateReminderTime", () => {
  it("takes 24-hour HH:MM only", () => {
    expect(validateReminderTime("19:00")).toBeNull();
    expect(validateReminderTime("07:45")).toBeNull();
    for (const bad of ["7:00", "24:00", "19:60", "19:00:00", "", 1900]) expect(validateReminderTime(bad)).not.toBeNull();
  });
});
