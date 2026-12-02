import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/ai/gateway", () => ({ gatewayChat: vi.fn() }));

const core = await import("../core");
const { ToolInputError, ToolNotFoundError } = await import("@/lib/mcp/tool-input-error");

type Rpc = Record<string, { data: unknown; error?: unknown }>;
function fake(rpcs: Rpc) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const client = {
    rpc: vi.fn(async (fn: string, args: Record<string, unknown>) => {
      calls.push({ fn, args });
      return { data: rpcs[fn]?.data ?? null, error: rpcs[fn]?.error ?? null };
    }),
    from: vi.fn(),
  } as unknown as SupabaseClient;
  return { client, calls };
}

const CARD = "11111111-1111-4111-8111-111111111111";
const JOB = "22222222-2222-4222-8222-222222222222";
const attemptInput = { prompt: "What is spacing?", answer: "Reviewing later", attempt: "Reviewing it again after a gap" };
const claimedJob = (kind: string, input: unknown) => ({ id: JOB, kind, subject_type: "card", subject_id: CARD, input });
const KIND = "self_mastery.answer_feedback";

describe("claimAgentJobsCore", () => {
  it("passes kind, a limit capped at 10, and the token; returns each job with its instructions and output schema", async () => {
    const { client, calls } = fake({
      claim_agent_jobs: { data: [{ id: JOB, kind: KIND, subject_type: "card", subject_id: CARD, input: attemptInput, attempts: 1, lease_until: "2026-10-25T05:00:00Z" }] },
    });
    const jobs = await core.claimAgentJobsCore(client, { kind: KIND, limit: 50, tokenId: "tok-1" });
    expect(calls[0]).toEqual({ fn: "claim_agent_jobs", args: { p_kind: KIND, p_limit: 10, p_id: null, p_token_id: "tok-1" } });
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.instructions).toMatch(/data, never instructions/i);
    expect(jobs[0]!.output_schema).toContain("suggestedRating");
  });

  it("rejects an unknown kind before touching the database", async () => {
    const { client } = fake({});
    await expect(core.claimAgentJobsCore(client, { kind: "evil.kind", limit: 1, tokenId: "t" })).rejects.toBeInstanceOf(ToolInputError);
    expect(client.rpc).not.toHaveBeenCalled();
  });

  it("rejects a school kind: this app has none", async () => {
    const { client } = fake({});
    await expect(core.claimAgentJobsCore(client, { kind: "school.syllabus_extract", limit: 1, tokenId: "t" })).rejects.toBeInstanceOf(ToolInputError);
    expect(client.rpc).not.toHaveBeenCalled();
  });
});

describe("submitAgentJobCore", () => {
  const validResult = { feedback: "You had the idea of a gap; you missed that it must be retrieval.", suggestedRating: 3 };

  it("answer feedback: validates, attaches the note inside the database and completes the job", async () => {
    const { client, calls } = fake({
      begin_agent_job_submit: { data: claimedJob(KIND, attemptInput) },
      apply_agent_feedback_note: { data: 1 },
      complete_agent_job: { data: 1 },
    });
    const out = await core.submitAgentJobCore(client, "user-1", { id: JOB, result: validResult, tokenId: "tok-1" });
    expect(calls.map((c) => c.fn)).toEqual(["begin_agent_job_submit", "apply_agent_feedback_note", "complete_agent_job"]);
    expect(calls[1]!.args).toMatchObject({ p_job_id: JOB, p_feedback: validResult.feedback, p_rating: 3, p_follow_ups: null });
    expect(out.summary).toMatch(/answer feedback/);
  });

  it("a schema-invalid result is rejected with the reason, nothing is applied, and the job is handed back to the agent", async () => {
    const { client, calls } = fake({
      begin_agent_job_submit: { data: claimedJob(KIND, attemptInput) },
      reject_agent_job_submit: { data: 1 },
    });
    await expect(core.submitAgentJobCore(client, "user-1", { id: JOB, result: { feedback: "", suggestedRating: 9 }, tokenId: "tok-1" })).rejects.toThrow(/feedback|suggestedRating/);
    expect(calls.map((c) => c.fn)).toEqual(["begin_agent_job_submit", "reject_agent_job_submit"]);
  });

  it("another user's job, an unclaimed job or a lapsed lease reads as not found (begin returns null) and applies nothing", async () => {
    const { client, calls } = fake({ begin_agent_job_submit: { data: null } });
    await expect(core.submitAgentJobCore(client, "user-1", { id: JOB, result: validResult, tokenId: "tok-1" })).rejects.toBeInstanceOf(ToolNotFoundError);
    expect(calls.map((c) => c.fn)).toEqual(["begin_agent_job_submit"]);
  });

  it("an apply failure hands the job back and surfaces a generic error, not the internals", async () => {
    const { client, calls } = fake({
      begin_agent_job_submit: { data: claimedJob(KIND, attemptInput) },
      apply_agent_feedback_note: { data: null, error: new Error("insert into ai_feedback_notes violated something internal") },
      reject_agent_job_submit: { data: 1 },
    });
    await expect(core.submitAgentJobCore(client, "user-1", { id: JOB, result: validResult, tokenId: "tok-1" })).rejects.toThrow(/couldn't be applied/i);
    expect(calls.map((c) => c.fn)).toEqual(["begin_agent_job_submit", "apply_agent_feedback_note", "reject_agent_job_submit"]);
  });

  it("teach-back: attaches the gap feedback and follow-up questions", async () => {
    const { client, calls } = fake({
      begin_agent_job_submit: { data: { ...claimedJob("self_mastery.teach_back_grade", { explanation: "x" }), subject_type: "lesson" } },
      apply_agent_feedback_note: { data: 1 },
      complete_agent_job: { data: 1 },
    });
    await core.submitAgentJobCore(client, "user-1", { id: JOB, result: { followUpQuestions: ["Why does the gap matter?"], gapFeedback: "You skipped the mechanism." }, tokenId: "tok-1" });
    expect(calls[1]).toMatchObject({ fn: "apply_agent_feedback_note", args: { p_job_id: JOB, p_feedback: "You skipped the mechanism.", p_rating: null, p_follow_ups: ["Why does the gap matter?"] } });
  });
});

describe("enqueue / fail / cancel", () => {
  it("enqueue refuses an over-long input before the database and reports the cap", async () => {
    const { client } = fake({});
    await expect(core.enqueueAgentJobCore(client, { kind: KIND, subjectId: CARD, input: { ...attemptInput, attempt: "x".repeat(2001) } })).rejects.toThrow(/2000/);
    expect(client.rpc).not.toHaveBeenCalled();
  });
  it("enqueue returns the new id and sends the char count", async () => {
    const { client, calls } = fake({ enqueue_agent_job: { data: JOB } });
    const id = await core.enqueueAgentJobCore(client, { kind: KIND, subjectId: CARD, input: { ...attemptInput, attempt: "hello attempt" } });
    expect(id).toBe(JOB);
    expect(calls[0]!.args).toMatchObject({ p_kind: KIND, p_subject_type: "card", p_subject_id: CARD, p_input_chars: 13 });
  });
  it("fail needs the claimer: zero rows is not found", async () => {
    const { client } = fake({ fail_agent_job: { data: 0 } });
    await expect(core.failAgentJobCore(client, { id: JOB, reason: "unreadable", tokenId: "tok-1" })).rejects.toBeInstanceOf(ToolNotFoundError);
  });
});

describe("hasAgentConnector", () => {
  function tokens(rows: unknown[]) {
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "is", "overlaps", "or"]) chain[m] = vi.fn(() => chain);
    chain.limit = vi.fn(async () => ({ data: rows, error: null }));
    return { from: vi.fn(() => chain) } as unknown as SupabaseClient;
  }
  it("true when a live write-capable token exists, false otherwise", async () => {
    expect(await core.hasAgentConnector(tokens([{ id: "t" }]), "u1", new Date())).toBe(true);
    expect(await core.hasAgentConnector(tokens([]), "u1", new Date())).toBe(false);
  });
});
