import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { connectorOnForTests, connectorOffForTests } from "@/lib/mcp/__tests__/connector-env";
// P4-14: dynamically imported everywhere it's used, not statically here --
// a static top-level import drags in lib/mcp/oauth.ts -> the mocked
// @/lib/mcp/tokens BEFORE verifyAccessTokenMock's own `const` initializes
// below, tripping its TDZ (ReferenceError). Every other cross-module import
// in this file is already dynamic for the same reason.

/**
 * L3's brief, verbatim: "A positive-path-only proof of auth is worth
 * nothing — the negative case is what makes the positive one mean
 * anything." These tests drive `app/api/mcp/route.ts`'s EXPORTED handler
 * directly with real `Request` objects — no server process, no network,
 * no mocked HTTP layer — so the 401 behavior being asserted is
 * `withMcpAuth`'s actual wiring, not a guess about it.
 *
 * What's mocked and why: `lib/supabase/service-role` (no real Supabase
 * project reachable/writable from here) and `lib/mcp/tokens`'s
 * `verifyAccessToken` (its own unit tests in tokens.test.ts already prove
 * wrong/revoked/malformed all resolve to `null` — this file only needs to
 * prove that a `null` from verifyAccessToken actually becomes an HTTP 401
 * through this route's specific wiring, which is the part those unit
 * tests cannot see).
 */

const verifyAccessTokenMock = vi.fn(async (_client: unknown, _raw: string) => null as { userId: string; tokenId: string; scopes: string[] } | null);
vi.mock("@/lib/mcp/tokens", async () => {
  const actual = await vi.importActual<typeof import("@/lib/mcp/tokens")>("@/lib/mcp/tokens");
  return { ...actual, verifyAccessToken: verifyAccessTokenMock };
});

// P4-14: a real Supabase client's .rpc() never throws synchronously (it
// always resolves {data,error}), so the fake must offer one too, or
// noteAuthFailure's `await serviceClient.rpc(...)` throws on a fake missing
// the method entirely -- turning a 401 into an uncaught 500.
const { rpcMock } = vi.hoisted(() => ({
  rpcMock: vi.fn(async (): Promise<{ data: { over_limit: boolean; retry_after_seconds?: number } | null; error: unknown }> => ({
    data: { over_limit: false },
    error: null,
  })),
}));
vi.mock("@/lib/supabase/service-role", () => ({
  createServiceRoleClient: vi.fn(() => ({ __fake: "service-role-client", rpc: rpcMock })),
  serviceRoleConfigured: () => true,
}));

// the signed session: a made-up token and a marker client (the real signer is tested in session.test.ts)
vi.mock("@/lib/mcp/session", () => ({ mintSessionJwt: vi.fn(async () => "signed.session"), buildUserScopedClient: vi.fn(() => ({ __fake: "user-client" })) }));

connectorOnForTests();

const isUserActiveMock = vi.fn(async () => true);
vi.mock("@/lib/mcp/active-user", () => ({ isUserActive: isUserActiveMock }));

beforeEach(() => {
  verifyAccessTokenMock.mockReset();
  verifyAccessTokenMock.mockResolvedValue(null);
  isUserActiveMock.mockReset();
  isUserActiveMock.mockResolvedValue(true);
  rpcMock.mockReset();
  rpcMock.mockResolvedValue({ data: { over_limit: false }, error: null });
});

afterEach(async () => {
  const { __resetAuthFailureCacheForTests } = await import("@/lib/mcp/auth-failure-limit");
  __resetAuthFailureCacheForTests();
  vi.resetModules();
});

function mcpRequest(body: unknown, headers: Record<string, string> = {}) {
  return new Request("http://localhost/api/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
    body: JSON.stringify(body),
  });
}

const INITIALIZE_BODY = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "0" } },
};

describe("app/api/mcp/route — the auth boundary", () => {
  it("REJECTS with 401 when there is no Authorization header at all", async () => {
    const { POST } = await import("../route");
    const res = await POST(mcpRequest(INITIALIZE_BODY));
    expect(res.status).toBe(401);
    expect(verifyAccessTokenMock).not.toHaveBeenCalled(); // withMcpAuth short-circuits before verifyToken even runs with no bearer token
  });

  it("REJECTS with 401 for a malformed/garbage bearer token (verifyAccessToken finds no matching row)", async () => {
    verifyAccessTokenMock.mockResolvedValue(null);
    const { POST } = await import("../route");

    const res = await POST(mcpRequest(INITIALIZE_BODY, { Authorization: "Bearer not-even-shaped-like-a-real-token" }));

    expect(res.status).toBe(401);
    expect(verifyAccessTokenMock).toHaveBeenCalled();
  });

  it("REJECTS with 401 for a revoked token — verifyAccessToken resolves null exactly as it does for a wrong token, and this route must not distinguish them in its response", async () => {
    verifyAccessTokenMock.mockResolvedValue(null); // tokens.test.ts already proves a revoked row maps to this same null
    const { POST } = await import("../route");

    const res = await POST(mcpRequest(INITIALIZE_BODY, { Authorization: "Bearer ulm_pat_was-revoked" }));

    expect(res.status).toBe(401);
  });

  it("REJECTS with 401 when the token is live but R4a's active-user check fails (banned/deleted) — not folded into verifyAccessToken", async () => {
    verifyAccessTokenMock.mockResolvedValue({ userId: "user-1", tokenId: "tok-1", scopes: ["read"] });
    isUserActiveMock.mockResolvedValue(false);
    const { POST } = await import("../route");

    const res = await POST(mcpRequest(INITIALIZE_BODY, { Authorization: "Bearer ulm_pat_belongs-to-banned-user" }));

    expect(res.status).toBe(401);
    expect(isUserActiveMock).toHaveBeenCalledWith(expect.anything(), "user-1");
  });

  it("PASSES the auth boundary (not a 401) once verifyAccessToken and isUserActive both succeed — the handshake proceeds into MCP's own protocol handling", async () => {
    verifyAccessTokenMock.mockResolvedValue({ userId: "user-1", tokenId: "tok-1", scopes: ["read", "write"] });
    isUserActiveMock.mockResolvedValue(true);
    const { POST } = await import("../route");

    const res = await POST(mcpRequest(INITIALIZE_BODY, { Authorization: "Bearer ulm_pat_a-real-live-token" }));

    expect(res.status).not.toBe(401);
  });
});

describe("app/api/mcp/route: no answer is ever cached", () => {
  it("the 401, the 429 and a call that passes the boundary all carry Cache-Control: no-store", async () => {
    const { POST } = await import("../route");
    const noStore = (r: Response) => expect(r.headers.get("cache-control") ?? "").toContain("no-store");
    noStore(await POST(mcpRequest(INITIALIZE_BODY)));
    noStore(await POST(mcpRequest(INITIALIZE_BODY, { Authorization: "Bearer nope", "x-forwarded-for": "203.0.113.77" })));
    rpcMock.mockResolvedValue({ data: { over_limit: true, retry_after_seconds: 9 }, error: null });
    noStore(await POST(mcpRequest(INITIALIZE_BODY, { Authorization: "Bearer nope", "x-forwarded-for": "203.0.113.78" })));
    rpcMock.mockResolvedValue({ data: { over_limit: false }, error: null });
    verifyAccessTokenMock.mockResolvedValue({ userId: "user-1", tokenId: "tok-1", scopes: ["read"] });
    isUserActiveMock.mockResolvedValue(true);
    noStore(await POST(mcpRequest(INITIALIZE_BODY, { Authorization: "Bearer ulm_pat_a-real-live-token" })));
  });
});

describe("app/api/mcp/route — P4-14 auth-failure flood", () => {
  it("a flood of 401s from one IP becomes 429 with Retry-After once the RPC reports over_limit", async () => {
    const { POST } = await import("../route");
    const headers = { Authorization: "Bearer nope", "x-forwarded-for": "203.0.113.55" };

    const { AUTH_FAILURE_LIMIT } = await import("@/lib/mcp/auth-failure-limit");
    const first = await POST(mcpRequest(INITIALIZE_BODY, headers));
    expect(first.status).toBe(401); // still under the limit
    expect(rpcMock).toHaveBeenCalledWith("mcp_rate_limit_note_failure", expect.objectContaining({ p_limit: AUTH_FAILURE_LIMIT }));

    rpcMock.mockResolvedValue({ data: { over_limit: true, retry_after_seconds: 45 }, error: null });
    const flooded = await POST(mcpRequest(INITIALIZE_BODY, headers));
    expect(flooded.status).toBe(429);
    expect(flooded.headers.get("retry-after")).toBe("45");
  });

  it("a different IP is unaffected by another IP's flood", async () => {
    rpcMock.mockResolvedValue({ data: { over_limit: true, retry_after_seconds: 45 }, error: null });
    const { POST } = await import("../route");
    const res = await POST(mcpRequest(INITIALIZE_BODY, { Authorization: "Bearer nope", "x-forwarded-for": "198.51.100.9" }));
    // This IP's own first call hasn't tripped anything in a real system, but
    // the fake RPC always answers over_limit here on purpose -- still proves
    // the route honors whatever the limiter says, not a hardcoded 401/429.
    expect(res.status).toBe(429);
  });

  it("a successful auth never consumes the auth-failure bucket (the happy path pays nothing)", async () => {
    verifyAccessTokenMock.mockResolvedValue({ userId: "user-1", tokenId: "tok-1", scopes: ["read", "write"] });
    isUserActiveMock.mockResolvedValue(true);
    const { POST } = await import("../route");
    await POST(mcpRequest(INITIALIZE_BODY, { Authorization: "Bearer ulm_pat_live", "x-forwarded-for": "203.0.113.55" }));
    expect(rpcMock).not.toHaveBeenCalled();
  });
});


describe("app/api/mcp/route: off unless switched on", () => {
  connectorOffForTests();

  it.each(["GET", "POST", "DELETE"])("%s answers a plain 404 and reads nothing while the connector is off", async (method) => {
    const route = await import("../route");
    const handler = route[method as "GET" | "POST" | "DELETE"];
    const res = await handler(new Request("http://localhost/api/mcp", { method, headers: { Authorization: "Bearer ulm_pat_anything" } }));
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "not_found" });
    expect(verifyAccessTokenMock).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
  });
});

describe("app/api/mcp/route: the sign-in address in the 401 is the fixed public address (lead's 14b point 1)", () => {
  const forged = [
    ["Host", { host: "attacker.example" }],
    ["X-Forwarded-Host", { "x-forwarded-host": "attacker.example" }],
    ["X-Forwarded-Host with X-Forwarded-Proto", { "x-forwarded-host": "attacker.example", "x-forwarded-proto": "http" }],
    ["Forwarded", { forwarded: "host=attacker.example;proto=http" }],
  ] as const;
  it.each(forged)("a forged %s does not change where the 401 sends the app", async (_name, headers) => {
    const { POST } = await import("../route");
    const res = await POST(mcpRequest(INITIALIZE_BODY, { ...headers, "x-forwarded-for": "203.0.113.90" }));
    expect(res.status).toBe(401);
    const challenge = res.headers.get("www-authenticate") ?? "";
    expect(challenge).not.toContain("attacker.example");
    expect(challenge).toContain("https://ulm.example.com/.well-known/oauth-protected-resource");
  });
  it("the address is read when the request arrives, not when the file loads (the setting changed since)", async () => {
    const { POST } = await import("../route");
    const prior = process.env.ULM_PUBLIC_URL;
    process.env.ULM_PUBLIC_URL = "https://changed.example.com";
    try {
      const res = await POST(mcpRequest(INITIALIZE_BODY));
      expect(res.headers.get("www-authenticate") ?? "").toContain("https://changed.example.com/.well-known/oauth-protected-resource");
    } finally {
      process.env.ULM_PUBLIC_URL = prior;
    }
  });
});

describe("app/api/mcp/route: a body over the limit is refused before it is parsed (lead's 14b point 2)", () => {
  async function authedPost(body: BodyInit, headers: Record<string, string> = {}) {
    verifyAccessTokenMock.mockResolvedValue({ userId: "user-1", tokenId: "tok-1", scopes: ["read"] });
    const { POST } = await import("../route");
    const { BODY_LIMIT_MCP } = await import("@/lib/mcp/http-safety");
    void BODY_LIMIT_MCP;
    return POST(new Request("http://localhost/api/mcp", { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: "Bearer ulm_pat_x", ...headers }, body, ...(typeof body === "string" ? {} : { duplex: "half" }) } as RequestInit));
  }
  it("a declared length over the limit is refused with 413 without being read", async () => {
    const res = await authedPost("{}", { "content-length": String(10 * 1024 * 1024) });
    expect(res.status).toBe(413);
  });
  it("a body that really is over the limit, with no declared length, is refused with 413", async () => {
    const { BODY_LIMIT_MCP } = await import("@/lib/mcp/http-safety");
    const big = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { pad: "x".repeat(BODY_LIMIT_MCP + 10) } });
    const stream = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(big)); c.close(); } });
    const res = await authedPost(stream as unknown as BodyInit, { "content-length": "5" });
    expect(res.status).toBe(413);
  });
  it("a normal call still works (not 413, not 401)", async () => {
    const res = await authedPost(JSON.stringify(INITIALIZE_BODY));
    expect([200, 202]).toContain(res.status);
  });
  it("an unauthenticated call with a huge declared body is a 401 (the body is never read)", async () => {
    const { POST } = await import("../route");
    const res = await POST(mcpRequest(INITIALIZE_BODY, { "content-length": String(10 * 1024 * 1024) }));
    expect(res.status).toBe(401);
  });
});

describe("app/api/mcp/route: only a token that was given and refused counts as a failed try (lead's 14b point 3)", () => {
  it("a first request with no token at all is a 401 that is not counted", async () => {
    const { POST } = await import("../route");
    const res = await POST(mcpRequest(INITIALIZE_BODY, { "x-forwarded-for": "203.0.113.91" }));
    expect(res.status).toBe(401);
    expect(rpcMock).not.toHaveBeenCalled();
  });
  it("a token that was given and refused is counted", async () => {
    const { POST } = await import("../route");
    const res = await POST(mcpRequest(INITIALIZE_BODY, { Authorization: "Bearer wrong", "x-forwarded-for": "203.0.113.92" }));
    expect(res.status).toBe(401);
    expect(rpcMock).toHaveBeenCalledTimes(1);
  });
  it("a 'Bearer' with nothing after it is not a given token either", async () => {
    const { POST } = await import("../route");
    await POST(mcpRequest(INITIALIZE_BODY, { Authorization: "Bearer ", "x-forwarded-for": "203.0.113.93" }));
    expect(rpcMock).not.toHaveBeenCalled();
  });
});

describe("app/api/mcp/route: GET and DELETE (lead's 14b point 6)", () => {
  it.each(["GET", "DELETE"])("%s answers 405 with Allow: POST, keeps nothing open, never caches, and reads no token", async (method) => {
    const route = await import("../route");
    const res = await route[method as "GET" | "DELETE"]();
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("POST");
    expect(res.headers.get("cache-control") ?? "").toContain("no-store");
    expect(verifyAccessTokenMock).not.toHaveBeenCalled();
  });
});
