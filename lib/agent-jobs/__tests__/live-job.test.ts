import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hasLiveAgentJob } from "../live-job";

function client(rows: unknown[] | null, error: unknown = null) {
  const calls: { method: string; args: unknown[] }[] = [];
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "limit", "returns"]) chain[m] = vi.fn((...args: unknown[]) => (calls.push({ method: m, args }), chain));
  chain.then = (resolve: (v: { data: unknown; error: unknown }) => void) => resolve({ data: rows, error });
  return { client: { from: vi.fn(() => chain) } as unknown as SupabaseClient, calls };
}
const job = (explanation: unknown) => ({ id: "j", input: { explanation } });
const Q = { kind: "self_mastery.teach_back_grade", subjectId: "l1", inputField: "explanation", inputValue: "my text" };

describe("hasLiveAgentJob (15d point 9: a repeat must not queue a second job for the same explanation)", () => {
  it("is true when a live job of that kind for that lesson holds that exact text (compared in code)", async () => {
    const { client: c } = client([job("other"), job("my text")]);
    expect(await hasLiveAgentJob(c, "u1", Q)).toBe(true);
  });

  it("asks only for the few live jobs of that lesson: the person's text is NEVER put in the request address (15d r2 point 3)", async () => {
    const long = "private ".repeat(500);
    const { client: c, calls } = client([job(long)]);
    expect(await hasLiveAgentJob(c, "u1", { ...Q, inputValue: long })).toBe(true);
    const eq = calls.filter((x) => x.method === "eq").map((x) => x.args);
    expect(eq).toEqual(expect.arrayContaining([["user_id", "u1"], ["kind", "self_mastery.teach_back_grade"], ["subject_id", "l1"]]));
    expect(calls.find((x) => x.method === "in")!.args).toEqual(["status", ["pending", "claimed", "applying"]]);
    expect(calls.find((x) => x.method === "limit")).toBeTruthy(); // bounded
    // nothing the person typed appears in any filter, select, or other argument of the request
    expect(JSON.stringify(calls)).not.toContain("private");
    expect(JSON.stringify(calls)).not.toContain("input->>");
  });

  it("is false when no live job has that text (a different text, a missing field, another type)", async () => {
    expect(await hasLiveAgentJob(client([job("other text")]).client, "u1", Q)).toBe(false);
    expect(await hasLiveAgentJob(client([{ id: "j", input: {} }]).client, "u1", Q)).toBe(false);
    expect(await hasLiveAgentJob(client([{ id: "j", input: null }]).client, "u1", Q)).toBe(false);
    expect(await hasLiveAgentJob(client([job(123)]).client, "u1", Q)).toBe(false);
    // a longer text that merely starts with (or contains) the new one is a different explanation
    expect(await hasLiveAgentJob(client([job("my text and more")]).client, "u1", Q)).toBe(false);
    expect(await hasLiveAgentJob(client([job("so my text")]).client, "u1", Q)).toBe(false);
    expect(await hasLiveAgentJob(client([]).client, "u1", Q)).toBe(false);
    expect(await hasLiveAgentJob(client(null).client, "u1", Q)).toBe(false);
  });

  it("is false (so the job is queued as before) when the lookup itself fails: a failed check never blocks the person", async () => {
    expect(await hasLiveAgentJob(client(null, { message: "boom" }).client, "u1", Q)).toBe(false);
    const broken = { from: () => { throw new Error("no db"); } } as unknown as SupabaseClient;
    expect(await hasLiveAgentJob(broken, "u1", Q)).toBe(false);
  });
});
