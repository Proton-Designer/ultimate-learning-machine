/**
 * The settings check as one command:  npm run check:settings
 *
 * Prints every setting that is missing or badly shaped, by NAME only (never a value, or any piece of one), and ends with a failing
 * exit code when there is a problem. It looks at the settings of the place it runs: to check your local file use
 * `npm run check:settings` (it reads .env.local when that file exists); to check the settings of the hosting service, put them in
 * the environment of this command. Needs Node 22.18 or newer (it runs the TypeScript file directly).
 */
import { settingsReport } from "../lib/config/settings-check.ts";

const report = settingsReport(process.env);
console.log(report.text);
process.exitCode = report.ok ? 0 : 1;
