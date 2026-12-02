import { describe, expect, it } from "vitest";
import { checkSettings, describeProblems, OPTIONAL_SETTINGS, PROBLEM_TEXT, REQUIRED_SETTINGS, settingsReport, VAPID_SETTINGS } from "../settings-check";

/** A set of settings that is fine. Every value is made up for the test. */
const GOOD = {
  NEXT_PUBLIC_SUPABASE_URL: "https://project.example.test",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "anon-0123456789-abcdefghij",
  SUPABASE_SERVICE_ROLE_KEY: "service-0123456789-klmnopqrst",
  API_KEY_ENCRYPTION_SECRET: "enc-0123456789-0123456789-0123456789",
  SELF_MASTERY_INGESTION_SECRET: "ing-9876543210-9876543210-9876543210",
};
const withChange = (change: Record<string, string | undefined>) => ({ ...GOOD, ...change });
const problemsOf = (change: Record<string, string | undefined>) => checkSettings(withChange(change)).map((p) => `${p.name}:${p.kind}`);

describe("a good set of settings", () => {
  it("has no problem, with or without the optional ones", () => {
    expect(checkSettings(GOOD)).toEqual([]);
    expect(checkSettings({ ...GOOD, BOOK_MAX_UPLOAD_BYTES: "52428800", SELF_MASTERY_INGESTION_CONCURRENCY: "3", SELF_MASTERY_GC_BOOK_PDF: "false" })).toEqual([]);
    expect(settingsReport(GOOD)).toEqual({ ok: true, text: expect.stringContaining("all required settings are present") });
  });

  it("knows the same five required names that the rest of the app reads", () => {
    expect([...REQUIRED_SETTINGS].sort()).toEqual(Object.keys(GOOD).sort());
    expect(OPTIONAL_SETTINGS).toEqual([
      "BOOK_MAX_UPLOAD_BYTES",
      "SELF_MASTERY_INGESTION_CONCURRENCY",
      "SELF_MASTERY_GC_BOOK_PDF",
      "NEXT_PUBLIC_VAPID_PUBLIC_KEY",
      "VAPID_PRIVATE_KEY",
      "VAPID_SUBJECT",
      "CRON_SECRET",
    ]);
    expect([...VAPID_SETTINGS]).toEqual(["NEXT_PUBLIC_VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY", "VAPID_SUBJECT"]);
  });

  it("does not change what it is given", () => {
    const input = Object.freeze({ ...GOOD });
    expect(() => checkSettings(input)).not.toThrow();
  });
});

describe.each(REQUIRED_SETTINGS)("%s", (name) => {
  it("is named as missing when it is not there", () => {
    expect(problemsOf({ [name]: undefined })).toEqual([`${name}:missing`]);
  });
  it("is named as missing when it is empty", () => {
    expect(problemsOf({ [name]: "" })).toEqual([`${name}:missing`]);
  });
  it("is named when it has a space or a line break in it, at the end or inside", () => {
    expect(problemsOf({ [name]: GOOD[name as keyof typeof GOOD] + "\n" })).toEqual([`${name}:has_spaces`]);
    expect(problemsOf({ [name]: " " + GOOD[name as keyof typeof GOOD] })).toEqual([`${name}:has_spaces`]);
  });
});

describe("the web address of the project", () => {
  it.each(["not a url", "project.example.test", "ftp://project.example.test", "javascript:alert(1)", "https://"])("refuses %j", (v) => {
    expect(problemsOf({ NEXT_PUBLIC_SUPABASE_URL: v })[0]).toMatch(/^NEXT_PUBLIC_SUPABASE_URL:(not_a_web_address|has_spaces)$/);
  });
  it.each(["http://127.0.0.1:54321", "https://project.example.test", "http://localhost:54321/"])("accepts %j", (v) => {
    expect(problemsOf({ NEXT_PUBLIC_SUPABASE_URL: v })).toEqual([]);
  });
});

describe("keys and secrets: the length rules", () => {
  it.each(["NEXT_PUBLIC_SUPABASE_ANON_KEY", "SUPABASE_SERVICE_ROLE_KEY"])("%s is too short under 20 characters and fine at exactly 20", (name) => {
    expect(problemsOf({ [name]: "a".repeat(19) + (name.startsWith("SUPA") ? "" : "") })).toEqual([`${name}:too_short`]);
    const twenty = name === "SUPABASE_SERVICE_ROLE_KEY" ? "s".repeat(20) : "k".repeat(20);
    expect(problemsOf({ [name]: twenty })).toEqual([]);
  });
  it.each(["API_KEY_ENCRYPTION_SECRET", "SELF_MASTERY_INGESTION_SECRET"])("%s is too short under 32 characters and fine at exactly 32", (name) => {
    expect(problemsOf({ [name]: "a".repeat(31) })).toEqual([`${name}:too_short`]);
    expect(problemsOf({ [name]: (name === "API_KEY_ENCRYPTION_SECRET" ? "e" : "i").repeat(32) })).toEqual([]);
  });
  it.each(["changeme", "CHANGE-ME", "your_key_here", "password"])("a template placeholder %j is named", (v) => {
    expect(problemsOf({ API_KEY_ENCRYPTION_SECRET: v })).toEqual(["API_KEY_ENCRYPTION_SECRET:looks_like_a_placeholder"]);
  });
});

describe("two settings that must differ", () => {
  it("the service key must not be the public key", () => {
    const same = "same-0123456789-abcdefghij";
    expect(problemsOf({ NEXT_PUBLIC_SUPABASE_ANON_KEY: same, SUPABASE_SERVICE_ROLE_KEY: same })).toEqual(["SUPABASE_SERVICE_ROLE_KEY:same_as_another"]);
  });
  it("the timer secret must not be the encryption secret", () => {
    const same = "same-0123456789-0123456789-0123456789";
    expect(problemsOf({ API_KEY_ENCRYPTION_SECRET: same, SELF_MASTERY_INGESTION_SECRET: same })).toEqual(["SELF_MASTERY_INGESTION_SECRET:same_as_another"]);
  });
  it("names the other setting, never its value", () => {
    const same = "same-0123456789-abcdefghij";
    const text = describeProblems(checkSettings(withChange({ NEXT_PUBLIC_SUPABASE_ANON_KEY: same, SUPABASE_SERVICE_ROLE_KEY: same }))).join("\n");
    expect(text).toContain("SUPABASE_SERVICE_ROLE_KEY must not be the same as NEXT_PUBLIC_SUPABASE_ANON_KEY");
    expect(text).not.toContain(same);
  });
  it("does not also report 'same' when one of the two is already named for something else", () => {
    expect(problemsOf({ NEXT_PUBLIC_SUPABASE_ANON_KEY: "short", SUPABASE_SERVICE_ROLE_KEY: "short" })).toEqual(["NEXT_PUBLIC_SUPABASE_ANON_KEY:too_short", "SUPABASE_SERVICE_ROLE_KEY:too_short"]);
  });
});

describe("the optional settings: absent is fine, present must be well formed", () => {
  it.each([
    ["BOOK_MAX_UPLOAD_BYTES", ["0", "-5", "1.5", "ten", "", "5 MB", "99999999999999999999", "0x10", "1e3", "+5", " 5"]],
    ["SELF_MASTERY_INGESTION_CONCURRENCY", ["0", "-1", "two", "", "2.5", "0x3", "1e1"]],
  ])("%s refuses %j", (name, values) => {
    for (const v of values) expect(checkSettings({ ...GOOD, [name]: v }).map((p) => `${p.name}:${p.kind}`)).toEqual([`${name}:not_a_whole_number`]);
  });
  it("the clean-up switch must be exactly true or false", () => {
    for (const v of ["yes", "False", "0", "", "TRUE"]) expect(problemsOf({ SELF_MASTERY_GC_BOOK_PDF: v })).toEqual(["SELF_MASTERY_GC_BOOK_PDF:must_be_true_or_false"]);
    expect(problemsOf({ SELF_MASTERY_GC_BOOK_PDF: "true" })).toEqual([]);
  });
});

// Made-up values with the right shape (not real keys).
const PUB = "BPub0123456789_abcdefghijklmnopqrstuvwxyz-ABCDEFGHIJ";
const PRIV = "Priv0123456789_abcdefghijklmnopqrstuvwxyz";
const SUBJECT = "mailto:owner@example.test";
const VAPID_ALL = { NEXT_PUBLIC_VAPID_PUBLIC_KEY: PUB, VAPID_PRIVATE_KEY: PRIV, VAPID_SUBJECT: SUBJECT };
const CRON = "cron-0123456789-abcdefghij-0123456789";

describe("the web push (VAPID) settings go together", () => {
  it("all three left out, or all three empty, is fine (push is just off)", () => {
    expect(checkSettings(GOOD)).toEqual([]);
    expect(problemsOf({ NEXT_PUBLIC_VAPID_PUBLIC_KEY: "", VAPID_PRIVATE_KEY: "", VAPID_SUBJECT: "" })).toEqual([]);
  });
  it("all three well formed is fine, with a mailto: or an https:// subject", () => {
    expect(problemsOf(VAPID_ALL)).toEqual([]);
    expect(problemsOf({ ...VAPID_ALL, VAPID_SUBJECT: "https://app.example.test" })).toEqual([]);
  });
  it.each(Object.keys(VAPID_ALL))("%s alone is named for the OTHER two as missing", (only) => {
    const others = Object.keys(VAPID_ALL).filter((n) => n !== only);
    expect(problemsOf({ [only]: VAPID_ALL[only as keyof typeof VAPID_ALL] })).toEqual(others.map((n) => `${n}:missing`));
  });
  it.each(Object.keys(VAPID_ALL))("%s missing from a full set is named as missing (and only that one)", (name) => {
    expect(problemsOf({ ...VAPID_ALL, [name]: undefined })).toEqual([`${name}:missing`]);
    expect(problemsOf({ ...VAPID_ALL, [name]: "" })).toEqual([`${name}:missing`]);
  });
  it.each(["NEXT_PUBLIC_VAPID_PUBLIC_KEY", "VAPID_PRIVATE_KEY"])("%s must have the shape of a push key", (name) => {
    for (const v of ["short", "a".repeat(19), "a".repeat(201), "has+plus/slash=" + "a".repeat(20), "a".repeat(30) + "."]) expect(problemsOf({ ...VAPID_ALL, [name]: v })).toEqual([`${name}:not_a_push_key`]);
    expect(problemsOf({ ...VAPID_ALL, [name]: "k".repeat(20) })).toEqual([]);
    expect(problemsOf({ ...VAPID_ALL, [name]: "k".repeat(200) })).toEqual([]);
  });
  it("the subject must be a mailto: or an https:// address", () => {
    for (const v of ["owner@example.test", "http://app.example.test", "mailto:", "mailto:nobody", "javascript:alert(1)", "https://"]) {
      expect(problemsOf({ ...VAPID_ALL, VAPID_SUBJECT: v })).toEqual([`VAPID_SUBJECT:not_mailto_or_https`]);
    }
  });
  it.each(Object.keys(VAPID_ALL))("%s with a space or a line break in it is named", (name) => {
    expect(problemsOf({ ...VAPID_ALL, [name]: VAPID_ALL[name as keyof typeof VAPID_ALL] + "\n" })).toEqual([`${name}:has_spaces`]);
  });
  it("the private key must not be the public one (the public one is shipped to every browser)", () => {
    expect(problemsOf({ ...VAPID_ALL, VAPID_PRIVATE_KEY: PUB })).toEqual(["VAPID_PRIVATE_KEY:same_as_another"]);
  });
  it("agrees with the app's own reading of the settings (vapid.ts): clean here means push is set up there", async () => {
    const { getVapidConfig } = await import("../../notifications/vapid");
    expect(problemsOf(VAPID_ALL)).toEqual([]);
    expect(getVapidConfig({ ...GOOD, ...VAPID_ALL })).not.toBeNull();
    expect(getVapidConfig({ ...GOOD, ...VAPID_ALL, VAPID_PRIVATE_KEY: "" })).toBeNull();
  });
});

describe("CRON_SECRET (the cards-due timer's secret)", () => {
  it("left out or empty is fine (the timer call is then refused by the app, nothing else breaks)", () => {
    expect(problemsOf({ CRON_SECRET: undefined })).toEqual([]);
    expect(problemsOf({ CRON_SECRET: "" })).toEqual([]);
  });
  it("a good one is fine; under 32 characters is too short, at exactly 32 fine", () => {
    expect(problemsOf({ CRON_SECRET: CRON })).toEqual([]);
    expect(problemsOf({ CRON_SECRET: "c".repeat(31) })).toEqual(["CRON_SECRET:too_short"]);
    expect(problemsOf({ CRON_SECRET: "c".repeat(32) })).toEqual([]);
  });
  it("a space, a line break or a template placeholder is named", () => {
    expect(problemsOf({ CRON_SECRET: CRON + "\n" })).toEqual(["CRON_SECRET:has_spaces"]);
    expect(problemsOf({ CRON_SECRET: "changeme" })).toEqual(["CRON_SECRET:looks_like_a_placeholder"]);
  });
  it("must differ from the book-processing secret and from the encryption secret", () => {
    expect(problemsOf({ CRON_SECRET: GOOD.SELF_MASTERY_INGESTION_SECRET })).toEqual(["CRON_SECRET:same_as_another"]);
    expect(problemsOf({ CRON_SECRET: GOOD.API_KEY_ENCRYPTION_SECRET })).toEqual(["CRON_SECRET:same_as_another"]);
    const p = checkSettings(withChange({ CRON_SECRET: GOOD.SELF_MASTERY_INGESTION_SECRET }))[0];
    expect(p.other).toBe("SELF_MASTERY_INGESTION_SECRET");
    expect(checkSettings(withChange({ CRON_SECRET: GOOD.API_KEY_ENCRYPTION_SECRET }))[0].other).toBe("API_KEY_ENCRYPTION_SECRET");
  });
  it("two empty secrets are not 'the same' (an empty CRON_SECRET beside a missing one is only the missing one)", () => {
    expect(problemsOf({ CRON_SECRET: "", SELF_MASTERY_INGESTION_SECRET: "" })).toEqual(["SELF_MASTERY_INGESTION_SECRET:missing"]);
  });
  it("no value, and no piece of one, reaches the report (equal secrets, bad keys, bad subject)", () => {
    const SENT = "ZQXV7391-sentinel-cron-0123456789-0123456789";
    const reports = [
      settingsReport({ ...GOOD, CRON_SECRET: GOOD.SELF_MASTERY_INGESTION_SECRET }).text,
      settingsReport({ ...GOOD, CRON_SECRET: SENT + " x" }).text,
      settingsReport({ ...GOOD, CRON_SECRET: "ZQXV7391" }).text,
      settingsReport({ ...GOOD, ...VAPID_ALL, NEXT_PUBLIC_VAPID_PUBLIC_KEY: "ZQXV7391+sentinel" }).text,
      settingsReport({ ...GOOD, ...VAPID_ALL, VAPID_PRIVATE_KEY: PUB }).text,
      settingsReport({ ...GOOD, ...VAPID_ALL, VAPID_SUBJECT: "ZQXV7391-sentinel" }).text,
      settingsReport({ ...GOOD, NEXT_PUBLIC_VAPID_PUBLIC_KEY: PUB }).text,
    ];
    for (const t of reports) {
      expect(t).toMatch(/problem/);
      for (const piece of ["ZQXV", "sentinel", "7391", GOOD.SELF_MASTERY_INGESTION_SECRET, GOOD.API_KEY_ENCRYPTION_SECRET, PUB, PRIV, "owner@example.test"]) expect(t).not.toContain(piece);
    }
  });
});

describe("every problem at once", () => {
  it("reports all of them, in a fixed order, from an empty set of settings", () => {
    expect(checkSettings({}).map((p) => p.name)).toEqual([...REQUIRED_SETTINGS]);
    const r = settingsReport({});
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/^Settings check: 5 problems\./);
  });
});

describe("a value is NEVER printed, nor any piece of it", () => {
  // A sentinel that no fixed phrase contains. If any part of a value reached the text, one of these checks would see it.
  const SENTINEL = "ZQXV7391-sentinel-value-0042";
  const BAD_VALUES: Record<string, string[]> = {
    NEXT_PUBLIC_SUPABASE_URL: [`ftp://${SENTINEL}`, `${SENTINEL} x`, SENTINEL],
    NEXT_PUBLIC_SUPABASE_ANON_KEY: [`${SENTINEL} x`, SENTINEL.slice(0, 15)],
    SUPABASE_SERVICE_ROLE_KEY: [`${SENTINEL}\n`, SENTINEL.slice(0, 15)],
    API_KEY_ENCRYPTION_SECRET: [`${SENTINEL} x`, SENTINEL],
    SELF_MASTERY_INGESTION_SECRET: [`${SENTINEL} x`, SENTINEL],
    BOOK_MAX_UPLOAD_BYTES: [SENTINEL],
    SELF_MASTERY_INGESTION_CONCURRENCY: [SENTINEL],
    SELF_MASTERY_GC_BOOK_PDF: [SENTINEL],
  };

  it.each(Object.entries(BAD_VALUES).flatMap(([name, values]) => values.map((v) => [name, v] as const)))("%s = a bad value: the report holds the name and a fixed phrase only", (name, value) => {
    const report = settingsReport({ ...GOOD, [name]: value });
    const everything = JSON.stringify(checkSettings({ ...GOOD, [name]: value })) + "\n" + describeProblems(checkSettings({ ...GOOD, [name]: value })).join("\n") + "\n" + report.text;
    expect(report.ok).toBe(false);
    expect(everything).toContain(name);
    for (const piece of ["ZQXV", "sentinel", "7391", "0042"]) expect(everything).not.toContain(piece);
  });

  it("two equal secrets: neither the value nor its length appears", () => {
    const same = "ZQXV7391-sentinel-same-0123456789-0123456789";
    const text = settingsReport({ ...GOOD, API_KEY_ENCRYPTION_SECRET: same, SELF_MASTERY_INGESTION_SECRET: same }).text;
    expect(text).not.toContain("ZQXV");
    expect(text).not.toContain(String(same.length));
  });

  it("the good values never appear either, even when other settings are wrong", () => {
    const text = settingsReport({ ...GOOD, NEXT_PUBLIC_SUPABASE_URL: "nonsense" }).text;
    for (const v of Object.values(GOOD)) expect(text).not.toContain(v);
  });

  it("uses only the fixed phrases: every line is a name followed by one of them", () => {
    const lines = describeProblems(checkSettings({ ...GOOD, NEXT_PUBLIC_SUPABASE_URL: "x y", API_KEY_ENCRYPTION_SECRET: "short", BOOK_MAX_UPLOAD_BYTES: "no" }));
    const phrases = Object.values(PROBLEM_TEXT);
    for (const l of lines) expect(phrases.some((p) => l.includes(p))).toBe(true);
    expect(lines).toHaveLength(3);
  });
});
