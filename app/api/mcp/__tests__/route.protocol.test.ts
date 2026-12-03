// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { connectorOnForTests } from "@/lib/mcp/__tests__/connector-env";

/**
 * The real MCP wire protocol through the real route: initialize, tools/list and tools/call as JSON-RPC over the route's exported
 * handlers (the real mcp-handler and SDK do the protocol; only the databases and the signer are stand-ins). Proves the whole chain:
 * bearer token -> one verified path -> scope -> rate limit -> read as the person -> audit.
 */
const verifyAccessTokenMock = vi.fn();
vi.mock("@/lib/mcp/tokens", async () => ({ ...(await vi.importActual<typeof import("@/lib/mcp/tokens")>("@/lib/mcp/tokens")), verifyAccessToken: (...a: unknown[]) => verifyAccessTokenMock(...a) }));
vi.mock("@/lib/mcp/active-user", () => ({ isUserActive: vi.fn(async () => true) }));
vi.mock("next/server", () => ({ after: (task: () => unknown) => void task() }));

const BOOK_ROWS = [{ id: "b1", title: "Deep Work", author: "C. Newport", status: "ready", progress_pct: 100, lesson_count: 12, created_at: "2026-11-01T00:00:00Z" }];
const userCalls: [string, ...unknown[]][] = [];
vi.mock("@/lib/mcp/session", () => ({
  mintSessionJwt: vi.fn(async () => "fake.session.jwt"),
  buildUserScopedClient: vi.fn(() => ({
    from: (table: string) => {
      userCalls.push(["from", table]);
      const chain: Record<string, unknown> = {};
      for (const m of ["select", "eq", "is", "order", "gte", "lte"]) chain[m] = (...a: unknown[]) => (userCalls.push([m, ...a]), chain);
      chain.range = async () => ({ data: BOOK_ROWS, error: null, count: 1 });
      chain.maybeSingle = async () => ({ data: table === "profiles" ? { timezone: "America/Chicago" } : BOOK_ROWS[0], error: null });
      return chain;
    },
  })),
}));

const audit: Record<string, unknown>[] = [];
const serviceClient = {
  from: vi.fn((table: string) => {
    const chain: Record<string, unknown> = {};
    for (const m of ["select", "eq", "gte", "update", "is"]) chain[m] = vi.fn(() => chain);
    chain.then = (r: (v: unknown) => void) => r({ data: null, error: null, count: 0 });
    chain.insert = vi.fn((row: Record<string, unknown>) => (table === "mcp_audit_log" && audit.push(row), { then: (r: (v: { error: null }) => void) => r({ error: null }) }));
    return chain;
  }),
  rpc: vi.fn(async () => ({ data: { allowed: true, over_limit: false }, error: null })),
};
vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: () => serviceClient, serviceRoleConfigured: () => true }));

connectorOnForTests();

async function rpc(body: unknown, scopes: string[] = ["read"], token = "ulm_pat_live") {
  verifyAccessTokenMock.mockResolvedValue({ userId: "user-1", tokenId: "tok-1", scopes });
  const { POST } = await import("../route");
  const res = await POST(new Request("http://localhost/api/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` }, body: JSON.stringify(body) }));
  const text = await res.text();
  const data = text.startsWith("{") ? text : (text.split("\n").find((l) => l.startsWith("data:")) ?? "").slice(5);
  return { status: res.status, json: data ? JSON.parse(data) : null };
}
const INIT = { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } } };
const call = (name: string, args: unknown, scopes?: string[]) => rpc({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } }, scopes);

describe("the MCP wire protocol through the route", () => {
  it("initialize names the ULM server and sends the instructions that point at list_capabilities", async () => {
    const { json } = await rpc(INIT);
    expect(json.result.serverInfo.name).toBe("ulm-mcp");
    expect(json.result.instructions).toMatch(/list_capabilities\(\) first/);
    expect(JSON.stringify(json)).not.toMatch(/lifeos|life os/i);
  });

  it("tools/list shows exactly the two read tools (no write, widget or scheduler tool exists yet)", async () => {
    const { json } = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    expect(json.result.tools.map((t: { name: string }) => t.name).sort()).toEqual(["list_capabilities", "read"]);
  });

  it("list_capabilities answers the person's local date and the two domains, and is audited", async () => {
    audit.length = 0;
    const { json } = await call("list_capabilities", {});
    const payload = JSON.parse(json.result.content[0].text);
    expect(payload.today.timezone).toBe("America/Chicago");
    expect(payload.domains.map((d: { domain: string }) => d.domain).sort()).toEqual(["agent", "self_mastery"]);
    expect(audit[0]).toMatchObject({ tool_name: "list_capabilities", operation: "discovery.list_capabilities", outcome: "ok", user_id: "user-1", token_id: "tok-1" });
  });

  it("read returns the person's rows through the whole chain, and the audit row records the operation, not the answer", async () => {
    audit.length = 0;
    userCalls.length = 0;
    const { json } = await call("read", { domain: "self_mastery", entity: "book" });
    const payload = JSON.parse(json.result.content[0].text);
    expect(payload.items[0]).toMatchObject({ id: "b1", title: "Deep Work" });
    expect(userCalls).toContainEqual(["eq", "user_id", "user-1"]);
    expect(userCalls).toContainEqual(["is", "deleted_at", null]);
    expect(audit[0]).toMatchObject({ tool_name: "read", operation: "self_mastery.book.read", outcome: "ok" });
    expect(JSON.stringify(audit)).not.toContain("Deep Work");
    expect(JSON.stringify(audit)).not.toContain("ulm_pat_live");
  });

  it("a jobs-only token is denied a read, audited as denied, and no row is read", async () => {
    audit.length = 0;
    userCalls.length = 0;
    const { json } = await call("read", { domain: "self_mastery", entity: "book" }, ["jobs"]);
    expect(json.result.isError).toBe(true);
    expect(userCalls).toHaveLength(0);
    expect(audit.map((a) => a.outcome)).toEqual(["denied"]);
  });

  it("a bad entity gets the valid names back, never an internal error", async () => {
    const { json } = await call("read", { domain: "self_mastery", entity: "nope" });
    expect(json.result.isError).toBe(true);
    expect(json.result.content[0].text).toMatch(/Known entities: .*book/);
  });

  it("an unknown tool (write, widget_manage, scheduler_manage) does not exist", async () => {
    for (const name of ["write", "widget_manage", "scheduler_manage", "list_everything"]) {
      const { json } = await call(name, {});
      expect(json.error ?? json.result?.isError, name).toBeTruthy();
    }
  });

  it("invalid arguments are refused by the schema before any row is read", async () => {
    userCalls.length = 0;
    const { json } = await call("read", { domain: "self_mastery", entity: "book", limit: 500 });
    expect(json.error ?? json.result?.isError).toBeTruthy();
    expect(userCalls).toHaveLength(0);
  });
});
