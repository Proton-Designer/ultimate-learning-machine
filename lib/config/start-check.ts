import { settingsReport } from "./settings-check";

/**
 * Runs the settings check when the server starts and writes the result to the log. It only ever LOGS: a problem never stops the
 * app (the person running it may be fixing the settings right now, and tests and `next dev` must start without a full set). Only a
 * production start is checked, so tests and local development stay quiet. The log gets names and fixed phrases, never a value.
 */
export function logSettingsAtStart(env: Readonly<Record<string, string | undefined>>, log: (line: string) => void = (l) => console.error(l)): boolean {
  if (env.NODE_ENV !== "production") return false;
  try {
    const report = settingsReport(env);
    if (!report.ok) log(report.text);
    return !report.ok;
  } catch {
    return false;
  }
}
