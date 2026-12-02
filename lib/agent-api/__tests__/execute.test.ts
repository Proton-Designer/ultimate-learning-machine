// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { AuthInfoLike } from "@/lib/mcp/auth-info";
import { ToolInputError, ToolNotFoundError } from "@/lib/mcp/tool-input-error";
import { executeOperation, GENERIC_TOOL_ERROR_MESSAGE, AUDIT_FAILED_MESSAGE, AUDIT_EXPECTED_ERROR_CHARS, UNEXPECTED_ERROR_SUMMARY, shouldAuditRateLimitDenial, __resetRateLimitAuditForTests, type OperationSpec } from "../execute";

/**
 * The operation core: scope -> rate limit -> run as the person (with the client the request was authenticated with) -> audit.
 * Nothing here signs: the signer is mocked to throw if the core ever calls it.
 */
vi.mock("@/lib/mcp/session", () => ({
  mintSessionJwt: () => {
    throw new Error("the operation core must not sign a session");
  },
  buildUserScopedClient: () => {
    throw new Error("the operation core must not build a client");
  },
}));

function makeServiceClient(opts: { rateLimited?: boolean; auditInsertError?: unknown } = {}) {
  const inserts: Record<string, unknown>[] = [];
  const events: string[] = [];
  const rpc = vi.fn(async (_name: string, args: Record<string, unknown>) =>
    opts.rateLimited ? { data: { allowed: false, limited_key: `tok:${String((args.p_keys as string[])[0]).split(":")[1]}`, retry_after_seconds: 23 }, error: null } : { data: { allowed: true }, error: null },
  );
  const from = vi.fn(() => {
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "gte", "update", "is"]) chain[m] = vi.fn(() => chain);
    chain.then = (resolve: (v: unknown) => void) => resolve({ data: null, error: null });
    chain.insert = vi.fn((row: Record<string, unknown>) => {
      inserts.push(row);
      events.push(`audit:${String(row.outcome)}`);
      return { then: (resolve: (v: unknown) => void) => resolve({ error: opts.auditInsertError ?? null }) };
    });
    return chain;
  });
  return { client: { from, rpc } as unknown as SupabaseClient, inserts, events, rpc };
}

const USER_CLIENT = { __fake: "the person's own client" } as unknown as SupabaseClient;
const auth = (scopes: string[]): AuthInfoLike => ({ scopes, extra: { userId: "user-1", tokenId: "tok-1", client: USER_CLIENT } });
const TOOL_RESULT = { content: [{ type: "text" as const, text: '{"items":[]}' }], structuredContent: { items: [] } };

function op(overrides: Partial<OperationSpec> = {}): OperationSpec {
  return { toolName: "read", operation: "self_mastery.book.read", requiredScope: "read", args: { domain: "self_mastery", entity: "book" }, run: vi.fn(async () => ({ result: TOOL_RESULT, summary: "1 book" })), ...overrides };
}

beforeEach(() => {
  vi.clearAllMocks();
  __resetRateLimitAuditForTests();
});

describe("executeOperation", () => {
  it("runs as the person's own client, returns the tool's own result untouched, and audits one ok row", async () => {
    const svc = makeServiceClient();
    const spec = op();
    const result = await executeOperation(svc.client, auth(["read"]), spec, "mcp");
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.toolResult).toBe(TOOL_RESULT);
    expect(spec.run).toHaveBeenCalledWith(USER_CLIENT, "user-1", { tokenId: "tok-1" });
    expect(svc.inserts).toHaveLength(1);
    expect(svc.inserts[0]).toMatchObject({ user_id: "user-1", token_id: "tok-1", tool_name: "read", operation: "self_mastery.book.read", outcome: "ok", transport: "mcp" });
  });

  it.each([undefined, { scopes: ["read"] }, { scopes: ["read"], extra: { userId: "u" } }, { scopes: ["read"], extra: { userId: "u", tokenId: "t" } }])("an unauthenticated or half-authenticated call (%j) runs nothing and writes no audit row", async (info) => {
    const svc = makeServiceClient();
    const spec = op();
    const result = await executeOperation(svc.client, info as AuthInfoLike | undefined, spec, "mcp");
    expect(result).toMatchObject({ ok: false, code: "unauthenticated", status: 401 });
    expect(spec.run).not.toHaveBeenCalled();
    expect(svc.inserts).toHaveLength(0);
  });

  it("a token without the needed scope is denied, audited as denied, and nothing runs", async () => {
    const svc = makeServiceClient();
    const spec = op({ requiredScope: "write", toolName: "write", operation: "self_mastery.lesson.save" });
    const result = await executeOperation(svc.client, auth(["read"]), spec, "mcp");
    expect(result).toMatchObject({ ok: false, code: "insufficient_scope", status: 403 });
    expect(spec.run).not.toHaveBeenCalled();
    expect(svc.inserts.map((r) => r.outcome)).toEqual(["denied"]);
  });

  it("a jobs-only token is refused a read, and passes only the four job operations", async () => {
    const svc = makeServiceClient();
    const denied = await executeOperation(svc.client, auth(["jobs"]), op(), "mcp");
    expect(denied).toMatchObject({ ok: false, code: "insufficient_scope" });
    const ok = await executeOperation(svc.client, auth(["jobs"]), op({ operation: "agent.job.read" }), "mcp");
    expect(ok.ok).toBe(true);
  });

  it("a rate-limited call is denied with its retry time, audited, and nothing runs", async () => {
    const svc = makeServiceClient({ rateLimited: true });
    const spec = op();
    const result = await executeOperation(svc.client, auth(["read"]), spec, "mcp");
    expect(result).toMatchObject({ ok: false, code: "rate_limited", status: 429, retryAfterSeconds: 23 });
    expect(spec.run).not.toHaveBeenCalled();
    expect(svc.inserts.map((r) => r.outcome)).toEqual(["denied"]);
  });

  it("the audit row is written AFTER the operation ran", async () => {
    const svc = makeServiceClient();
    const order: string[] = [];
    const spec = op({ run: vi.fn(async () => (order.push("run"), { result: TOOL_RESULT, summary: "s" })) });
    svc.client.from = ((orig) => (t: string) => (order.push(`from:${t}`), orig(t)))(svc.client.from.bind(svc.client)) as never;
    await executeOperation(svc.client, auth(["read"]), spec, "mcp");
    expect(order.indexOf("run")).toBeLessThan(order.lastIndexOf("from:mcp_audit_log"));
  });

  it("an input error and a not-found error are shown to the caller; any other error is hidden behind a generic sentence and audited as an error", async () => {
    const svc = makeServiceClient();
    const bad = await executeOperation(svc.client, auth(["read"]), op({ run: async () => { throw new ToolInputError("Unknown entity \"x\"."); } }), "mcp");
    expect(bad).toMatchObject({ ok: false, code: "invalid_input", status: 400, message: 'Unknown entity "x".' });
    const missing = await executeOperation(svc.client, auth(["read"]), op({ run: async () => { throw new ToolNotFoundError("No such book."); } }), "mcp");
    expect(missing).toMatchObject({ ok: false, code: "not_found", status: 404 });
    const secret = await executeOperation(svc.client, auth(["read"]), op({ run: async () => { throw new Error("relation \"books\" SECRET-DETAIL"); } }), "mcp");
    expect(secret).toMatchObject({ ok: false, code: "internal", message: GENERIC_TOOL_ERROR_MESSAGE });
    expect(JSON.stringify(secret)).not.toContain("SECRET-DETAIL");
    expect(svc.inserts.map((r) => r.outcome)).toEqual(["error", "error", "error"]);
  });

  it("when the audit row cannot be written the call is reported as failed, never as a quiet success", async () => {
    const svc = makeServiceClient({ auditInsertError: { message: "db down" } });
    const result = await executeOperation(svc.client, auth(["read"]), op(), "mcp");
    expect(result).toMatchObject({ ok: false, code: "audit_failed", status: 503, message: AUDIT_FAILED_MESSAGE });
  });

  it("never signs a session itself (the mocked signer throws if called)", async () => {
    const svc = makeServiceClient();
    expect((await executeOperation(svc.client, auth(["read"]), op(), "mcp")).ok).toBe(true);
  });
});

describe("the audit record keeps no raw error text (lead's 14b point 4)", () => {
  it("an unexpected error (a database error that repeats a value from the call) is recorded as a fixed code, never its text", async () => {
    const svc = makeServiceClient();
    const spec = op({ run: vi.fn(async () => { throw new Error('duplicate key value violates unique constraint "x": Key (title)=(my private note about the chapter) already exists'); }) });
    const result = await executeOperation(svc.client, auth(["read"]), spec, "mcp");
    expect(result).toMatchObject({ ok: false, code: "internal" });
    expect(svc.inserts[0]).toMatchObject({ outcome: "error", result_summary: UNEXPECTED_ERROR_SUMMARY });
    expect(JSON.stringify(svc.inserts[0])).not.toContain("private note");
  });
  it("an expected error (a bad argument) keeps its own text, cut to a short length", async () => {
    const svc = makeServiceClient();
    const spec = op({ run: vi.fn(async () => { throw new ToolInputError("x".repeat(AUDIT_EXPECTED_ERROR_CHARS + 100)); }) });
    await executeOperation(svc.client, auth(["read"]), spec, "mcp");
    expect((svc.inserts[0].result_summary as string).length).toBe(AUDIT_EXPECTED_ERROR_CHARS);
    const svc2 = makeServiceClient();
    await executeOperation(svc2.client, auth(["read"]), op({ run: vi.fn(async () => { throw new ToolNotFoundError("No book found with id \"b\"."); }) }), "mcp");
    expect(svc2.inserts[0].result_summary).toBe('No book found with id "b".');
  });
});

describe("a looping app past its rate limit cannot fill the audit table (lead's 14b point 5)", () => {
  it("only the first rate-limited denial of a token in a minute writes an audit row; the answer is still the denial every time", async () => {
    const svc = makeServiceClient({ rateLimited: true });
    for (let i = 0; i < 5; i++) expect(await executeOperation(svc.client, auth(["read"]), op(), "mcp")).toMatchObject({ ok: false, code: "rate_limited" });
    expect(svc.inserts.filter((r) => r.outcome === "denied")).toHaveLength(1);
  });
  it("a different token has its own minute, and after the minute a row is written again", () => {
    expect(shouldAuditRateLimitDenial("t1", 1_000)).toBe(true);
    expect(shouldAuditRateLimitDenial("t1", 30_000)).toBe(false);
    expect(shouldAuditRateLimitDenial("t2", 30_000)).toBe(true);
    expect(shouldAuditRateLimitDenial("t1", 62_000)).toBe(true);
  });
  it("a missing-permission denial is always written (it is not a flood by itself)", async () => {
    const svc = makeServiceClient();
    for (let i = 0; i < 3; i++) await executeOperation(svc.client, auth([]), op(), "mcp");
    expect(svc.inserts.filter((r) => r.outcome === "denied")).toHaveLength(3);
  });
});
