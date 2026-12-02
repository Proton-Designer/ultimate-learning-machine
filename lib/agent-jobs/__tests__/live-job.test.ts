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

describe("hasLiveAgentJob (15d point 9: a repeat must not queue a second job for the same explanation)", () => {
  it("is true when a job of that kind for that lesson with that text is still waiting or being worked", async () => {
    const { client: c, calls } = client([{ id: "j1" }]);
    expect(await hasLiveAgentJob(c, "u1", { kind: "self_mastery.teach_back_grade", subjectId: "l1", inputField: "explanation", inputValue: "my text" })).toBe(true);
    const eq = calls.filter((x) => x.method === "eq").map((x) => x.args);
    expect(eq).toEqual(expect.arrayContaining([["user_id", "u1"], ["kind", "self_mastery.teach_back_grade"], ["subject_id", "l1"], ["input->>explanation", "my text"]]));
    expect(calls.find((x) => x.method === "in")!.args).toEqual(["status", ["pending", "claimed", "applying"]]);
  });
  it("is false when nothing matches", async () => {
    expect(await hasLiveAgentJob(client([]).client, "u1", { kind: "k", subjectId: "l1", inputField: "explanation", inputValue: "x" })).toBe(false);
    expect(await hasLiveAgentJob(client(null).client, "u1", { kind: "k", subjectId: "l1", inputField: "explanation", inputValue: "x" })).toBe(false);
  });
  it("is false (so the job is queued as before) when the lookup itself fails: a failed check never blocks the person", async () => {
    expect(await hasLiveAgentJob(client(null, { message: "boom" }).client, "u1", { kind: "k", subjectId: "l1", inputField: "explanation", inputValue: "x" })).toBe(false);
    const broken = { from: () => { throw new Error("no db"); } } as unknown as SupabaseClient;
    expect(await hasLiveAgentJob(broken, "u1", { kind: "k", subjectId: "l1", inputField: "explanation", inputValue: "x" })).toBe(false);
  });
});
