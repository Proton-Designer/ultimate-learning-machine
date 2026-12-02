import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { logSettingsAtStart } from "../../lib/config/start-check";

const ROOT = path.resolve(__dirname, "../..");
const GOOD = {
  NEXT_PUBLIC_SUPABASE_URL: "https://project.example.test",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-0123456789-abcdefghij",
  SUPABASE_SERVICE_ROLE_KEY: "service-0123456789-klmnopqrst",
  API_KEY_ENCRYPTION_SECRET: "enc-0123456789-0123456789-0123456789",
  SELF_MASTERY_INGESTION_SECRET: "ing-9876543210-9876543210-9876543210",
};

/** Runs the real command with ONLY the settings given (nothing inherited, so a .env file of this machine cannot leak in). */
function run(env: Record<string, string>) {
  const r = spawnSync(process.execPath, ["scripts/check-settings.ts"], { cwd: ROOT, env: { PATH: process.env.PATH ?? "", ...env } as unknown as NodeJS.ProcessEnv, encoding: "utf8" });
  return { code: r.status, out: (r.stdout ?? "") + (r.stderr ?? "") };
}

describe("npm run check:settings (the real command, run as its own process)", () => {
  it("ends well and says so when all settings are fine", () => {
    const r = run(GOOD);
    expect(r.code).toBe(0);
    expect(r.out).toContain("all required settings are present");
  });

  it("ends with a failing code and names every problem when settings are missing", () => {
    const r = run({});
    expect(r.code).toBe(1);
    for (const name of Object.keys(GOOD)) expect(r.out).toContain(`${name} is missing`);
  });

  it("never prints a value or a piece of one", () => {
    const secret = "ZQXV7391-sentinel-secret-0042";
    const r = run({ ...GOOD, API_KEY_ENCRYPTION_SECRET: secret, NEXT_PUBLIC_SUPABASE_URL: `ftp://${secret}`, BOOK_MAX_UPLOAD_BYTES: secret });
    expect(r.code).toBe(1);
    expect(r.out).toContain("API_KEY_ENCRYPTION_SECRET");
    expect(r.out).toContain("NEXT_PUBLIC_SUPABASE_URL");
    expect(r.out).toContain("BOOK_MAX_UPLOAD_BYTES");
    for (const piece of ["ZQXV", "sentinel", "7391", "0042"]) expect(r.out).not.toContain(piece);
    for (const v of Object.values(GOOD)) expect(r.out).not.toContain(v);
  });

  it("is wired to the package script that reads .env.local when it exists", () => {
    const pkg = JSON.parse(readFileSync(path.join(ROOT, "package.json"), "utf8"));
    expect(pkg.scripts["check:settings"]).toBe("node --env-file-if-exists=.env.local scripts/check-settings.ts");
  });
});

describe("the check at server start", () => {
  it("logs the problems, by name only, on a production start", () => {
    const lines: string[] = [];
    expect(logSettingsAtStart({ ...GOOD, NODE_ENV: "production", API_KEY_ENCRYPTION_SECRET: "ZQXV-short", SELF_MASTERY_INGESTION_SECRET: undefined }, (l) => lines.push(l))).toBe(true);
    const text = lines.join("\n");
    expect(text).toContain("API_KEY_ENCRYPTION_SECRET is too short");
    expect(text).toContain("SELF_MASTERY_INGESTION_SECRET is missing");
    for (const v of Object.values(GOOD)) expect(text).not.toContain(v);
    expect(text).not.toContain("ZQXV");
  });

  it("logs nothing when the settings are fine", () => {
    const lines: string[] = [];
    expect(logSettingsAtStart({ ...GOOD, NODE_ENV: "production" }, (l) => lines.push(l))).toBe(false);
    expect(lines).toEqual([]);
  });

  it.each(["test", "development", undefined])("does not check, and does not complain, when NODE_ENV is %s (tests and dev must start with no settings)", (mode) => {
    const lines: string[] = [];
    expect(logSettingsAtStart({ NODE_ENV: mode }, (l) => lines.push(l))).toBe(false);
    expect(lines).toEqual([]);
  });

  it("never stops the app: a log that throws is swallowed", () => {
    expect(() => logSettingsAtStart({ NODE_ENV: "production" }, () => { throw new Error("log broke"); })).not.toThrow();
  });
});
