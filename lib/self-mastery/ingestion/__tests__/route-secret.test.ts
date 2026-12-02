import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const timingSafeEqualSpy = vi.hoisted(() => vi.fn());
vi.mock("node:crypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("node:crypto")>();
  timingSafeEqualSpy.mockImplementation(actual.timingSafeEqual);
  return { ...actual, timingSafeEqual: timingSafeEqualSpy };
});

import { requireIngestionSecret, secretsMatch } from "../route-secret";

const SECRET = "a-long-random-shared-secret-1234567890";
const req = (authorization?: string) => new Request("http://localhost/api/self-mastery/ingestion/step", { method: "POST", headers: authorization === undefined ? {} : { authorization } });

describe("requireIngestionSecret", () => {
  const saved = process.env.SELF_MASTERY_INGESTION_SECRET;
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    if (saved === undefined) delete process.env.SELF_MASTERY_INGESTION_SECRET;
    else process.env.SELF_MASTERY_INGESTION_SECRET = saved;
  });

  it("lets the right secret through (returns null)", () => {
    process.env.SELF_MASTERY_INGESTION_SECRET = SECRET;
    expect(requireIngestionSecret(req(`Bearer ${SECRET}`))).toBeNull();
  });

  it("refuses EVERY call when the secret is unset: 503, even with a header", async () => {
    delete process.env.SELF_MASTERY_INGESTION_SECRET;
    for (const header of [undefined, "", "Bearer ", "Bearer undefined", "Bearer x", `Bearer ${SECRET}`]) {
      const res = requireIngestionSecret(req(header));
      expect(res?.status, String(header)).toBe(503);
    }
  });

  it("refuses EVERY call when the secret is the empty string, including an empty token (empty equals empty must not pass)", () => {
    process.env.SELF_MASTERY_INGESTION_SECRET = "";
    for (const header of [undefined, "", "Bearer ", "Bearer", "Bearer x"]) {
      expect(requireIngestionSecret(req(header))?.status, String(header)).toBe(503);
    }
  });

  it.each([
    ["no header", undefined],
    ["an empty header", ""],
    ["the scheme alone", "Bearer"],
    ["the scheme with nothing after it", "Bearer "],
    ["a wrong secret", "Bearer nope"],
    ["a wrong secret of the same length", `Bearer ${"x".repeat(SECRET.length)}`],
    ["the right secret with one character missing", `Bearer ${SECRET.slice(0, -1)}`],
    ["the right secret with one character added", `Bearer ${SECRET}x`],
    ["the right secret without the scheme", SECRET],
    ["the right secret under a lower-case scheme", `bearer ${SECRET}`],
    ["the right secret under Basic", `Basic ${SECRET}`],
  ])("refuses %s with 401", (_n, header) => {
    process.env.SELF_MASTERY_INGESTION_SECRET = SECRET;
    const res = requireIngestionSecret(req(header));
    expect(res?.status).toBe(401);
  });

  it("never puts the secret or what was sent in the answer", async () => {
    process.env.SELF_MASTERY_INGESTION_SECRET = SECRET;
    const res = requireIngestionSecret(req("Bearer guess-guess"))!;
    const text = await res.text();
    expect(text).not.toContain(SECRET);
    expect(text).not.toContain("guess-guess");
  });
});

describe("secretsMatch: constant time", () => {
  it("is true only for equal, non-empty strings", () => {
    expect(secretsMatch(SECRET, SECRET)).toBe(true);
    expect(secretsMatch("a", "b")).toBe(false);
    expect(secretsMatch("", "")).toBe(false);
    expect(secretsMatch(SECRET, "")).toBe(false);
  });

  it("compares equal-length digests whatever the lengths of the inputs (so length cannot be learned from timing)", () => {
    timingSafeEqualSpy.mockClear();
    expect(secretsMatch("short", SECRET)).toBe(false);
    expect(secretsMatch(SECRET + SECRET, SECRET)).toBe(false);
    expect(secretsMatch(SECRET, SECRET)).toBe(true);
    expect(timingSafeEqualSpy).toHaveBeenCalledTimes(3);
    for (const [a, b] of timingSafeEqualSpy.mock.calls as [Buffer, Buffer][]) {
      expect(a.length).toBe(32);
      expect(b.length).toBe(32);
    }
  });
});
