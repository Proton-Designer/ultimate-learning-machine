import { describe, expect, it, vi, beforeEach } from "vitest";
import { connectorOnForTests } from "@/lib/mcp/__tests__/connector-env";

vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: vi.fn(() => "service-client-marker"), serviceRoleConfigured: () => true }));
const noteAuthFailure = vi.fn(async (..._a: unknown[]) => ({ limited: false as const }));
vi.mock("@/lib/mcp/auth-failure-limit", async (importActual) => ({ ...(await importActual<typeof import("@/lib/mcp/auth-failure-limit")>()), noteAuthFailure: (...a: unknown[]) => noteAuthFailure(...a) }));
const isUserActive = vi.fn(async (..._args: unknown[]) => true);
vi.mock("@/lib/mcp/active-user", () => ({ isUserActive: (...args: unknown[]) => isUserActive(...args) }));

const consumeAuthorizationCode = vi.fn();
const mintRefreshToken = vi.fn();
const findAccessTokenForRefreshToken = vi.fn();
const getOAuthClient = vi.fn();
const runRefreshGrant = vi.fn();
const signInCodeStillThere = vi.fn();
const withdrawExchange = vi.fn();
vi.mock("@/lib/mcp/oauth", async (importActual) => {
  // formatOAuthTokenLabel is kept REAL (importActual), not mocked — it's a
  // pure function, and mocking it would make these tests assert against a
  // fake label shape instead of the real one that shipped the bug.
  const actual = await importActual<typeof import("@/lib/mcp/oauth")>();
  return {
    ...actual,
    consumeAuthorizationCode: (...args: unknown[]) => consumeAuthorizationCode(...args),
    mintRefreshToken: (...args: unknown[]) => mintRefreshToken(...args),
    findAccessTokenForRefreshToken: (...args: unknown[]) => findAccessTokenForRefreshToken(...args),
    getOAuthClient: (...args: unknown[]) => getOAuthClient(...args),
    runRefreshGrant: (...args: unknown[]) => runRefreshGrant(...args),
    signInCodeStillThere: (...args: unknown[]) => signInCodeStillThere(...args),
    withdrawExchange: (...args: unknown[]) => withdrawExchange(...args),
  };
});

const createAccessToken = vi.fn();
vi.mock("@/lib/mcp/tokens", async (importActual) => ({
  // Real constants (OAUTH_ACCESS_TOKEN_TTL_SECONDS), so expires_in is asserted against the shipped value, not a mock's.
  ...(await importActual<typeof import("@/lib/mcp/tokens")>()),
  createAccessToken: (...args: unknown[]) => createAccessToken(...args),
}));

import { POST } from "../route";

function formRequest(fields: Record<string, string>) {
  return new Request("https://ulm.example.com/api/mcp/oauth/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields).toString(),
  });
}

beforeEach(() => {
  isUserActive.mockReset();
  isUserActive.mockResolvedValue(true);
  consumeAuthorizationCode.mockReset();
  mintRefreshToken.mockReset();
  findAccessTokenForRefreshToken.mockReset();
  getOAuthClient.mockReset();
  getOAuthClient.mockResolvedValue(null); // default: unnamed client, unless a test overrides it
  createAccessToken.mockReset();
  runRefreshGrant.mockReset();
  signInCodeStillThere.mockReset();
  signInCodeStillThere.mockResolvedValue(true);
  withdrawExchange.mockReset();
});

connectorOnForTests();

describe("POST /api/mcp/oauth/token", () => {
  it("rejects an unknown/missing grant_type", async () => {
    const response = await POST(formRequest({ grant_type: "client_credentials" }));
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error).toBe("unsupported_grant_type");
  });

  describe("grant_type=authorization_code", () => {
    it("rejects a request missing any required field", async () => {
      const response = await POST(formRequest({ grant_type: "authorization_code", code: "x" }));
      expect(response.status).toBe(400);
      expect(consumeAuthorizationCode).not.toHaveBeenCalled();
    });

    it("surfaces consumeAuthorizationCode's own error rather than proceeding", async () => {
      consumeAuthorizationCode.mockResolvedValueOnce({ ok: false, error: "invalid_grant", message: "expired" });
      const response = await POST(
        formRequest({ grant_type: "authorization_code", code: "c", redirect_uri: "https://a.example.com/cb", client_id: "cid", code_verifier: "v" })
      );
      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body.error).toBe("invalid_grant");
      expect(createAccessToken).not.toHaveBeenCalled();
    });

    it("a person who was deleted or banned since they approved gets no token, and the same plain answer as any bad code", async () => {
      consumeAuthorizationCode.mockResolvedValueOnce({ ok: true, userId: "user-1", scopes: ["read"], resource: null });
      isUserActive.mockResolvedValueOnce(false);
      const response = await POST(formRequest({ grant_type: "authorization_code", code: "c", redirect_uri: "https://a.example.com/cb", client_id: "cid", code_verifier: "v" }));
      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body.error).toBe("invalid_grant");
      expect(body.error_description).toBe("Authorization code is invalid, already used, or expired.");
      expect(createAccessToken).not.toHaveBeenCalled();
      expect(mintRefreshToken).not.toHaveBeenCalled();
      expect(isUserActive).toHaveBeenCalledWith("service-client-marker", "user-1");
    });

    it("on success: mints an access token AND a refresh token (a 30-day mcp_oauth token, reported as expires_in)", async () => {
      consumeAuthorizationCode.mockResolvedValueOnce({ ok: true, userId: "user-1", scopes: ["read", "write"], resource: null });
      createAccessToken.mockResolvedValueOnce({ ok: true, token: "ulm_pat_new", status: { id: "tok-1", scopes: ["read", "write"] } });
      mintRefreshToken.mockResolvedValueOnce({ ok: true, refreshToken: "ulm_oauthrefresh_new" });

      const response = await POST(
        formRequest({ grant_type: "authorization_code", code: "c", redirect_uri: "https://a.example.com/cb", client_id: "cid", code_verifier: "v" })
      );

      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body.access_token).toBe("ulm_pat_new");
      expect(body.token_type).toBe("Bearer");
      expect(body.refresh_token).toBe("ulm_oauthrefresh_new");
      expect(body.scope).toBe("read write");
      expect(body.expires_in).toBe(30 * 24 * 60 * 60);
      // No client_name on record (default mock) -> the honest fallback label, never the raw client_id.
      expect(createAccessToken).toHaveBeenCalledWith("service-client-marker", "user-1", "OAuth: unnamed connector", ["read", "write"], {
        clientKind: "mcp_oauth",
        expiresAt: expect.any(String),
      });
      const { expiresAt } = createAccessToken.mock.calls[0][4] as { expiresAt: string };
      const msFromNow = Date.parse(expiresAt) - Date.now();
      expect(msFromNow).toBeGreaterThan(30 * 86_400_000 - 60_000);
      expect(msFromNow).toBeLessThanOrEqual(30 * 86_400_000);
    });

    it("if the code row is gone after minting (the person ended their connections meanwhile), nothing is handed out and the minted pair is taken back", async () => {
      consumeAuthorizationCode.mockResolvedValueOnce({ ok: true, codeId: "code-1", userId: "user-1", scopes: ["read"], resource: null });
      createAccessToken.mockResolvedValueOnce({ ok: true, token: "ulm_pat_new", status: { id: "tok-1", scopes: ["read"] } });
      mintRefreshToken.mockResolvedValueOnce({ ok: true, refreshToken: "ulm_oauthrefresh_new" });
      signInCodeStillThere.mockResolvedValueOnce(false);

      const response = await POST(formRequest({ grant_type: "authorization_code", code: "c", redirect_uri: "https://a.example.com/cb", client_id: "cid", code_verifier: "v" }));

      expect(response.status).toBe(400);
      const text = await response.text();
      expect(JSON.parse(text).error).toBe("invalid_grant");
      expect(text).not.toContain("ulm_pat_new");
      expect(text).not.toContain("ulm_oauthrefresh_new");
      expect(signInCodeStillThere).toHaveBeenCalledWith("service-client-marker", "code-1");
      expect(withdrawExchange).toHaveBeenCalledWith("service-client-marker", "user-1", "tok-1");
      // the look is AFTER both are minted: looking earlier would leave the same window open
      expect(signInCodeStillThere.mock.invocationCallOrder[0]!).toBeGreaterThan(mintRefreshToken.mock.invocationCallOrder[0]!);
    });

    it("an undisturbed exchange takes nothing back", async () => {
      consumeAuthorizationCode.mockResolvedValueOnce({ ok: true, codeId: "code-1", userId: "user-1", scopes: ["read"], resource: null });
      createAccessToken.mockResolvedValueOnce({ ok: true, token: "ulm_pat_new", status: { id: "tok-1", scopes: ["read"] } });
      mintRefreshToken.mockResolvedValueOnce({ ok: true, refreshToken: "ulm_oauthrefresh_new" });
      const response = await POST(formRequest({ grant_type: "authorization_code", code: "c", redirect_uri: "https://a.example.com/cb", client_id: "cid", code_verifier: "v" }));
      expect(response.status).toBe(200);
      expect(withdrawExchange).not.toHaveBeenCalled();
    });

    it("labels the minted token with the client's registered name, never the raw client_id — the actual /settings overflow + unreadable-label bug", async () => {
      consumeAuthorizationCode.mockResolvedValueOnce({ ok: true, userId: "user-1", scopes: ["read"], resource: null });
      getOAuthClient.mockResolvedValueOnce({ client_id: "ulm_client_Oqnz20Fqx4YJ2WbhzSFCROot", client_name: "Claude", redirect_uris: [], created_at: "2026-09-09T00:00:00Z" });
      createAccessToken.mockResolvedValueOnce({ ok: true, token: "ulm_pat_new", status: { id: "tok-1", scopes: ["read"] } });
      mintRefreshToken.mockResolvedValueOnce({ ok: true, refreshToken: "ulm_oauthrefresh_new" });

      await POST(
        formRequest({ grant_type: "authorization_code", code: "c", redirect_uri: "https://a.example.com/cb", client_id: "ulm_client_Oqnz20Fqx4YJ2WbhzSFCROot", code_verifier: "v" })
      );

      const label = createAccessToken.mock.calls[0][2] as string;
      expect(label).toBe("OAuth: Claude");
      expect(label).not.toContain("ulm_client_");
    });
  });

  describe("grant_type=refresh_token (one serialized grant)", () => {
    const FOUND = { accessTokenId: "tok-old", userId: "user-1", clientId: "cid" };

    it("rejects a missing refresh_token", async () => {
      const response = await POST(formRequest({ grant_type: "refresh_token", client_id: "cid" }));
      expect(response.status).toBe(400);
      expect(runRefreshGrant).not.toHaveBeenCalled();
    });

    it("a refresh without client_id is refused (invalid_request), and the token is not looked up or spent", async () => {
      const response = await POST(formRequest({ grant_type: "refresh_token", refresh_token: "rt" }));
      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe("invalid_request");
      expect(findAccessTokenForRefreshToken).not.toHaveBeenCalled();
      expect(runRefreshGrant).not.toHaveBeenCalled();
    });

    it("a refresh by ANOTHER client is refused (invalid_grant) without spending the token", async () => {
      findAccessTokenForRefreshToken.mockResolvedValueOnce(FOUND);
      const response = await POST(formRequest({ grant_type: "refresh_token", refresh_token: "rt", client_id: "someone-else" }));
      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe("invalid_grant");
      expect(runRefreshGrant).not.toHaveBeenCalled();
    });

    it.each(["cid ", "CID", "ci", "cidx", ""])("the client must match exactly: %j is refused", async (wrong) => {
      findAccessTokenForRefreshToken.mockResolvedValueOnce(FOUND);
      const response = await POST(formRequest({ grant_type: "refresh_token", refresh_token: "rt", client_id: wrong }));
      expect(response.status).toBe(400);
      expect(runRefreshGrant).not.toHaveBeenCalled();
    });

    it("a person who was deleted or banned gets no new token from a refresh, and the token is not spent", async () => {
      findAccessTokenForRefreshToken.mockResolvedValueOnce(FOUND);
      isUserActive.mockResolvedValueOnce(false);
      const response = await POST(formRequest({ grant_type: "refresh_token", refresh_token: "rt", client_id: "cid" }));
      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe("invalid_grant");
      expect(isUserActive).toHaveBeenCalledWith("service-client-marker", "user-1");
      expect(runRefreshGrant).not.toHaveBeenCalled();
    });

    it("an unknown refresh token is invalid_grant, and the grant never runs", async () => {
      findAccessTokenForRefreshToken.mockResolvedValueOnce(null);
      const response = await POST(formRequest({ grant_type: "refresh_token", refresh_token: "rt", client_id: "cid" }));
      expect(response.status).toBe(400);
      expect((await response.json()).error).toBe("invalid_grant");
      expect(runRefreshGrant).not.toHaveBeenCalled();
    });

    it("runs the grant with the client's label and a 30-day expiry, and returns the new tokens with expires_in and the carried-forward scopes", async () => {
      findAccessTokenForRefreshToken.mockResolvedValueOnce(FOUND);
      getOAuthClient.mockResolvedValueOnce({ client_id: "cid", client_name: "Claude", redirect_uris: [], created_at: "x" });
      runRefreshGrant.mockResolvedValueOnce({ outcome: "ok", accessToken: "ulm_pat_new", refreshToken: "ulm_oauthrefresh_new", accessTokenId: "tok-new", scopes: ["read"] });

      const response = await POST(formRequest({ grant_type: "refresh_token", refresh_token: "rt-live", client_id: "cid" }));

      expect(getOAuthClient).toHaveBeenCalledWith("service-client-marker", "cid");
      const [client, raw, params] = runRefreshGrant.mock.calls[0] as [string, string, { label: string; expiresAt: string }];
      expect(client).toBe("service-client-marker");
      expect(raw).toBe("rt-live");
      expect(params.label).toBe("OAuth: Claude");
      const ms = Date.parse(params.expiresAt) - Date.now();
      expect(ms).toBeGreaterThan(30 * 86_400_000 - 60_000);
      expect(ms).toBeLessThanOrEqual(30 * 86_400_000);

      expect(response.status).toBe(200);
      const body = await response.json();
      expect(body).toEqual({ access_token: "ulm_pat_new", token_type: "Bearer", expires_in: 30 * 24 * 60 * 60, scope: "read", refresh_token: "ulm_oauthrefresh_new" });
    });

    it("the answer's scope is what the grant carried forward, never the scope the request asked for (point 10)", async () => {
      findAccessTokenForRefreshToken.mockResolvedValueOnce(FOUND);
      getOAuthClient.mockResolvedValueOnce({ client_id: "cid", client_name: "Claude", redirect_uris: [], created_at: "x" });
      runRefreshGrant.mockResolvedValueOnce({ outcome: "ok", accessToken: "a", refreshToken: "r", accessTokenId: "t", scopes: ["read"] });
      const response = await POST(formRequest({ grant_type: "refresh_token", refresh_token: "rt-live", client_id: "cid", scope: "read write jobs" }));
      expect((await response.json()).scope).toBe("read");
    });

    it.each([
      ["reuse", /already been used/i],
      ["revoked", /revoked or no longer exists/i],
      ["invalid", /invalid/i],
    ] as const)("outcome %s -> 400 invalid_grant, no tokens in the response", async (outcome, message) => {
      findAccessTokenForRefreshToken.mockResolvedValueOnce(FOUND);
      runRefreshGrant.mockResolvedValueOnce({ outcome });
      const response = await POST(formRequest({ grant_type: "refresh_token", refresh_token: "rt", client_id: "cid" }));
      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body.error).toBe("invalid_grant");
      expect(body.error_description).toMatch(message);
      expect(body).not.toHaveProperty("access_token");
    });

    it("outcome error -> 500 with a GENERIC description (never DB text)", async () => {
      findAccessTokenForRefreshToken.mockResolvedValueOnce(FOUND);
      runRefreshGrant.mockResolvedValueOnce({ outcome: "error" });
      const response = await POST(formRequest({ grant_type: "refresh_token", refresh_token: "rt", client_id: "cid" }));
      expect(response.status).toBe(500);
      const body = await response.json();
      expect(body.error).toBe("server_error");
      expect(body.error_description).toBe("The token request couldn't be completed. Try again.");
    });

    it("outcome cap -> 500 with the clear 'revoke a connection' message", async () => {
      findAccessTokenForRefreshToken.mockResolvedValueOnce(FOUND);
      runRefreshGrant.mockResolvedValueOnce({ outcome: "cap" });
      const response = await POST(formRequest({ grant_type: "refresh_token", refresh_token: "rt", client_id: "cid" }));
      expect(response.status).toBe(500);
      expect((await response.json()).error_description).toMatch(/Revoke one in ULM Settings/);
    });

    it("never mints tokens itself on the refresh path (createAccessToken/mintRefreshToken are the authorization_code path only)", async () => {
      findAccessTokenForRefreshToken.mockResolvedValueOnce(FOUND);
      runRefreshGrant.mockResolvedValueOnce({ outcome: "ok", accessToken: "a", refreshToken: "r", accessTokenId: "t", scopes: ["read"] });
      await POST(formRequest({ grant_type: "refresh_token", refresh_token: "rt", client_id: "cid" }));
      expect(createAccessToken).not.toHaveBeenCalled();
      expect(mintRefreshToken).not.toHaveBeenCalled();
    });
  });
});

describe("answers are never cached, and the body is limited", () => {
  const GOOD_REFRESH = { accessTokenId: "tok-old", userId: "user-1", clientId: "cid" };

  it("a token answer carries Cache-Control: no-store (and Pragma: no-cache)", async () => {
    findAccessTokenForRefreshToken.mockResolvedValueOnce(GOOD_REFRESH);
    runRefreshGrant.mockResolvedValueOnce({ outcome: "ok", accessToken: "a", refreshToken: "r", accessTokenId: "t", scopes: ["read"] });
    const ok = await POST(formRequest({ grant_type: "refresh_token", refresh_token: "rt", client_id: "cid" }));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("cache-control")).toBe("no-store");
    expect(ok.headers.get("pragma")).toBe("no-cache");
  });

  it("a code exchange answer carries no-store", async () => {
    consumeAuthorizationCode.mockResolvedValueOnce({ ok: true, userId: "user-1", scopes: ["read"], resource: null });
    createAccessToken.mockResolvedValueOnce({ ok: true, token: "t", status: { id: "tok-1", scopes: ["read"] } });
    mintRefreshToken.mockResolvedValueOnce({ ok: true, refreshToken: "r" });
    const ok = await POST(formRequest({ grant_type: "authorization_code", code: "c", redirect_uri: "https://a.example.com/cb", client_id: "cid", code_verifier: "v" }));
    expect(ok.headers.get("cache-control")).toBe("no-store");
  });

  it.each([
    ["an unsupported grant", { grant_type: "password" }],
    ["a missing field", { grant_type: "authorization_code" }],
    ["an unknown refresh token", { grant_type: "refresh_token", refresh_token: "x", client_id: "cid" }],
  ])("an error answer (%s) carries no-store too", async (_n, fields) => {
    findAccessTokenForRefreshToken.mockResolvedValue(null);
    const res = await POST(formRequest(fields));
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("a body over the limit is refused with 413 before it is parsed, and nothing runs", async () => {
    const big = new Request("https://ulm.example.com/api/mcp/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "grant_type=refresh_token&refresh_token=" + "x".repeat(20_000) });
    const res = await POST(big);
    expect(res.status).toBe(413);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(runRefreshGrant).not.toHaveBeenCalled();
    expect(consumeAuthorizationCode).not.toHaveBeenCalled();
  });

  it("a JSON body over the limit is refused too", async () => {
    const big = new Request("https://ulm.example.com/api/mcp/oauth/token", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ grant_type: "refresh_token", refresh_token: "x".repeat(20_000) }) });
    expect((await POST(big)).status).toBe(413);
  });
});
