import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { AUDIT_MAX_ARGS_BYTES, AUDIT_MAX_STRING_CHARS, boundAuditArgs, writeAuditRow } from "../audit";

function makeClient(resolved: { error: unknown }) {
  const insert = vi.fn((row: Record<string, unknown>) => ({ then: (r: (v: typeof resolved) => void) => r(resolved), row }));
  const from = vi.fn(() => ({ insert }));
  return { client: { from } as unknown as SupabaseClient, from, insert };
}

describe("writeAuditRow", () => {
  it("inserts exactly the given fields into mcp_audit_log, including the resolved operation — never just the generic tool name", async () => {
    const { client, from, insert } = makeClient({ error: null });

    await writeAuditRow(client, {
      userId: "user-1",
      tokenId: "tok-1",
      toolName: "read",
      operation: "deen.prayer.read",
      args: { q: 1 },
      outcome: "ok",
      resultSummary: "done",
    });

    expect(from).toHaveBeenCalledWith("mcp_audit_log");
    expect(insert).toHaveBeenCalledWith({
      user_id: "user-1",
      token_id: "tok-1",
      tool_name: "read",
      operation: "deen.prayer.read",
      args: { q: 1 },
      outcome: "ok",
      result_summary: "done",
      transport: "mcp",
    });
  });

  it("P4-12: records the transport the call arrived on (migration 215), defaulting to mcp", async () => {
    const { client, insert } = makeClient({ error: null });
    await writeAuditRow(client, { userId: "u", tokenId: "t", toolName: "write", operation: "x.y.save", args: {}, outcome: "ok", transport: "scheduler" });
    expect(insert).toHaveBeenLastCalledWith(expect.objectContaining({ transport: "scheduler" }));
    await writeAuditRow(client, { userId: "u", tokenId: "t", toolName: "read", operation: "x.y.read", args: {}, outcome: "ok", transport: "rest" });
    expect(insert).toHaveBeenLastCalledWith(expect.objectContaining({ transport: "rest" }));
  });

  it("defaults args to {} and result_summary to null when omitted", async () => {
    const { client, insert } = makeClient({ error: null });
    await writeAuditRow(client, { userId: "u", tokenId: null, toolName: "t", operation: "x.y.read", args: undefined, outcome: "ok" });
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ args: {}, result_summary: null, token_id: null }));
  });

  it("THROWS on a DB error rather than swallowing it — the whole point is that a failed write must fail the call", async () => {
    const { client } = makeClient({ error: { message: "insert failed" } });
    await expect(
      writeAuditRow(client, { userId: "u", tokenId: "t", toolName: "x", operation: "x.y.read", args: {}, outcome: "error" }),
    ).rejects.toThrow(/insert failed/);
  });
});

describe("what an audit row keeps of a call's arguments", () => {
  it("short values stay as they are", () => {
    expect(boundAuditArgs({ entity: "book", limit: 5, filter: { id: "abc" } })).toEqual({ entity: "book", limit: 5, filter: { id: "abc" } });
  });
  it("a long text (a book's words, a private note) is replaced by its length and never written", () => {
    const secret = "my private note about the chapter ".repeat(20);
    const bounded = boundAuditArgs({ note: secret, nested: { deep: [secret] } });
    expect(JSON.stringify(bounded)).not.toContain("private note");
    expect(bounded).toEqual({ note: `<long text, ${secret.length} characters>`, nested: { deep: [`<long text, ${secret.length} characters>`] } });
    expect("x".repeat(AUDIT_MAX_STRING_CHARS).length).toBe(AUDIT_MAX_STRING_CHARS); // exactly at the limit is kept
    expect(boundAuditArgs({ a: "x".repeat(AUDIT_MAX_STRING_CHARS) })).toEqual({ a: "x".repeat(AUDIT_MAX_STRING_CHARS) });
  });
  it("many short values past the size cap keep only the top-level names", () => {
    const wide: Record<string, string> = {};
    for (let i = 0; i < 50; i++) wide[`key${i}`] = "v".repeat(110);
    const bounded = boundAuditArgs(wide) as { truncated?: boolean; bytes?: number; keys?: string[] };
    expect(JSON.stringify(wide).length).toBeGreaterThan(AUDIT_MAX_ARGS_BYTES);
    expect(bounded.truncated).toBe(true);
    expect(bounded.keys).toHaveLength(50);
    expect(JSON.stringify(bounded).length).toBeLessThan(AUDIT_MAX_ARGS_BYTES);
  });
  it("lists and depth are capped", () => {
    expect((boundAuditArgs({ ids: Array.from({ length: 500 }, (_, i) => String(i)) }) as { ids: string[] }).ids).toHaveLength(50);
    expect(JSON.stringify(boundAuditArgs({ a: { b: { c: { d: { e: "deep" } } } } }))).toContain("deeper than 4 levels");
  });
  it("the row that is written carries the bounded arguments", async () => {
    const { client, insert } = makeClient({ error: null });
    await writeAuditRow(client, { userId: "u", tokenId: "t", toolName: "read", operation: "x.y.read", args: { note: "n".repeat(500) }, outcome: "ok" });
    expect(insert).toHaveBeenCalledWith(expect.objectContaining({ args: { note: "<long text, 500 characters>" } }));
  });
});
