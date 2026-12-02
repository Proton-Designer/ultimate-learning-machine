// Maps an accent name to its CSS custom property (defined in app/globals.css).
export type AccentToken = "info" | "success" | "warning" | "noise" | "neutral";

export const ACCENT_VAR: Record<AccentToken, string> = {
  info: "--accent-info",
  success: "--accent-success",
  warning: "--accent-warning",
  noise: "--accent-noise",
  neutral: "--muted-foreground",
};
