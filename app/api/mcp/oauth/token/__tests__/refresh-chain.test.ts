// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeFakeMcpDb, type FakeMcpDb } from "@/lib/mcp/__tests__/fake-mcp-tables";
import { installRefreshGrantEmulation } from "@/lib/mcp/__tests__/fake-refresh-grant";
import { connectorOnForTests } from "@/lib/mcp/__tests__/connector-env";

/**
 * The refresh-token chain, through the real token route on an in-memory stand-in for the tables. (The SQL function the route
 * calls is proven on a real Postgres by scripts/test-connector-login.sh; this file proves the route's side: what it answers, and
 * that after a replayed refresh token nothing stays alive.)
 */
let db: FakeMcpDb;
vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: vi.fn(() => db.client), serviceRoleConfigured: () => true }));
vi.mock("@/lib/mcp/active-user", () => ({ isUserActive: vi.fn(async () => true) }));

const tokens = await import("@/lib/mcp/tokens");
const oauth = await import("@/lib/mcp/oauth");
const { POST } = await import("../route");

const USER = "user-1";
let A = ""; // first access token id
let RAW_A = "";
let R1 = "";

const refreshRequest = (refreshToken: string) =>
  new Request("https://ulm.example.com/api/mcp/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": "203.0.113.50" },
    body: new URLSearchParams({ grant_type: "refresh_token", refresh_token: refreshToken, client_id: "client-1" }).toString(),
  });
const liveTokens = () => db.tables.mcp_access_tokens.filter((t) => !t.revoked_at);

connectorOnForTests();

beforeEach(async () => {
  db = makeFakeMcpDb({ mcp_access_tokens: [], mcp_oauth_refresh_tokens: [], mcp_oauth_clients: [{ client_id: "client-1", client_name: "Claude", redirect_uris: ["https://app.example.com/cb"], created_at: new Date().toISOString() }] });
  installRefreshGrantEmulation(db);
  const minted = await tokens.createAccessToken(db.client, USER, "OAuth: Claude", ["read", "write"], { clientKind: "mcp_oauth" });
  if (!minted.ok || !minted.token || !minted.status) throw new Error(minted.message);
  RAW_A = minted.token;
  A = minted.status.id;
  const rt = await oauth.mintRefreshToken(db.client, { accessTokenId: A, clientId: "client-1", userId: USER });
  if (!rt.ok) throw new Error(rt.message);
  R1 = rt.refreshToken;
});

describe("refreshing", () => {
  it("rotates: a new access token and refresh token, the old access token dead, same scopes", async () => {
    const res = await POST(refreshRequest(R1));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.scope).toBe("read write");
    expect(body.access_token).not.toBe(RAW_A);
    expect(await tokens.verifyAccessToken(db.client, RAW_A)).toBeNull();
    expect(await tokens.verifyAccessToken(db.client, body.access_token)).not.toBeNull();
    expect(liveTokens()).toHaveLength(1);
  });

  it("the new refresh token works once, and the chain goes on", async () => {
    const first = await (await POST(refreshRequest(R1))).json();
    const second = await POST(refreshRequest(first.refresh_token));
    expect(second.status).toBe(200);
    expect(liveTokens()).toHaveLength(1);
  });
});

describe("a replayed refresh token cancels the whole chain", () => {
  it("replaying the first refresh token after it was used: refused, and every live token of the chain is revoked, including the newest", async () => {
    const first = await (await POST(refreshRequest(R1))).json();
    expect(liveTokens()).toHaveLength(1);

    const replay = await POST(refreshRequest(R1));
    expect(replay.status).toBe(400);
    const body = await replay.json();
    expect(body.error).toBe("invalid_grant");
    expect(body.access_token).toBeUndefined();

    expect(liveTokens()).toHaveLength(0);
    expect(await tokens.verifyAccessToken(db.client, first.access_token)).toBeNull();
  });

  it("after the replay, the newest refresh token (a thief or the owner) is also dead: no new live token", async () => {
    const first = await (await POST(refreshRequest(R1))).json();
    await POST(refreshRequest(R1)); // the replay
    const again = await POST(refreshRequest(first.refresh_token));
    expect(again.status).toBe(400);
    expect(liveTokens()).toHaveLength(0);
  });

  it("another person's chain on the same app is not touched", async () => {
    const other = await tokens.createAccessToken(db.client, "user-2", "OAuth: Claude", ["read"], { clientKind: "mcp_oauth" });
    if (!other.ok || !other.status) throw new Error(other.message);
    await oauth.mintRefreshToken(db.client, { accessTokenId: other.status.id, clientId: "client-1", userId: "user-2" });
    await POST(refreshRequest(R1));
    await POST(refreshRequest(R1)); // replay by user-1's chain
    expect(await tokens.verifyAccessToken(db.client, other.token!)).not.toBeNull();
  });
});

describe("a revoked access token is dead on every path of the login part", () => {
  beforeEach(async () => {
    expect(await tokens.verifyAccessToken(db.client, RAW_A)).not.toBeNull(); // control: live before
    await tokens.revokeAccessToken(db.client, USER, A);
  });

  it("verifyAccessToken (by hash) -> null", async () => {
    expect(await tokens.verifyAccessToken(db.client, RAW_A)).toBeNull();
  });

  it("getLiveTokenById (by id) -> null", async () => {
    expect(await tokens.getLiveTokenById(db.client, A)).toBeNull();
  });

  it("its own unused refresh token gives no new live token", async () => {
    const res = await POST(refreshRequest(R1));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe("invalid_grant");
    expect(liveTokens()).toHaveLength(0);
  });

  it("touchLastUsed does not stamp it", async () => {
    await tokens.touchLastUsed(db.client, A);
    expect(db.tables.mcp_access_tokens[0].last_used_at ?? null).toBeNull();
  });
});

describe("an unknown refresh token", () => {
  it("is invalid_grant and creates nothing", async () => {
    const res = await POST(refreshRequest("ulm_oauthrefresh_not-a-real-one"));
    expect(res.status).toBe(400);
    expect(liveTokens()).toHaveLength(1);
  });
});

describe("failed tries are counted", () => {
  it("each refused request counts one failed try; a good one counts none", async () => {
    const counted = vi.fn(() => ({ over_limit: false }));
    db.rpcHandlers.mcp_rate_limit_note_failure = counted;
    await POST(refreshRequest("ulm_oauthrefresh_never-issued"));
    expect(counted).toHaveBeenCalledTimes(1);
    expect((await POST(refreshRequest(R1))).status).toBe(200);
    expect(counted).toHaveBeenCalledTimes(1);
  });

  it("past the limit the answer is 429 with a retry time, and nothing is created", async () => {
    db.rpcHandlers.mcp_rate_limit_note_failure = () => ({ over_limit: true, retry_after_seconds: 42 });
    const res = await POST(refreshRequest("ulm_oauthrefresh_never-issued"));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("42");
    expect(liveTokens()).toHaveLength(1);
  });
});
