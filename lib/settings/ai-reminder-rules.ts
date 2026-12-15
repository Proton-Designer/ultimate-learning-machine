import { isProviderId, type ModelTier, type ProviderId } from "@/lib/ai/providers";

// Pure rules for Settings > AI and the reminder time: shared by the form (instant message) and the server (the real check).

export const MIN_CAP_USD = 1;
export const MAX_CAP_USD = 100;

export interface AiSettingsInput {
  capUsd: number;
  provider: ProviderId;
  modelTier: ModelTier;
}

export function validateAiSettings(input: unknown): string | null {
  const v = input as Partial<AiSettingsInput> | null;
  if (!v || typeof v !== "object") return "Something is missing. Reload and try again.";
  if (typeof v.capUsd !== "number" || !Number.isFinite(v.capUsd) || v.capUsd < MIN_CAP_USD || v.capUsd > MAX_CAP_USD) return `The monthly cap must be between $${MIN_CAP_USD} and $${MAX_CAP_USD}.`;
  if (Math.round(v.capUsd * 100) !== v.capUsd * 100) return "Use dollars and cents only (for example 12.50).";
  if (typeof v.provider !== "string" || !isProviderId(v.provider)) return "Pick an AI provider.";
  if (v.modelTier !== "cheap" && v.modelTier !== "capable") return "Pick a model.";
  return null;
}

/** "HH:MM", 24-hour, on the quarter hour or not: the reminder timer checks every few minutes. */
export function validateReminderTime(time: unknown): string | null {
  if (typeof time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return "Pick a time, for example 19:00.";
  return null;
}
