import { logSettingsAtStart } from "./lib/config/start-check";

/** Runs once when the server starts. Writes any missing or badly shaped setting to the log (by name only); never stops the app. */
export function register() {
  if (process.env.NEXT_RUNTIME === "edge") return;
  logSettingsAtStart(process.env);
}
