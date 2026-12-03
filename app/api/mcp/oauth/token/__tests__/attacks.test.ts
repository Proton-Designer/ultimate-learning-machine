/** Engineer 2's own attack tests against the 14a token and register routes (card 14a check). A failing test is a finding. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { connectorOnForTests } from "@/lib/mcp/__tests__/connector-env";
import { createHash } from "node:crypto";

vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: () => "service-client", serviceRoleConfigured: () => true }));
const isUserActive = vi.fn(async (..._a: unknown[]) => true);
vi.mock("@/lib/mcp/active-user", () => ({ isUserActive: (...a: unknown[]) => isUserActive(...a) }));
const consume = vi.fn();
const mintRefresh = vi.fn();
const findForRefresh = vi.fn();
const getClient = vi.fn();
const runRefresh = vi.fn();
const register = vi.fn();
vi.mock("@/lib/mcp/oauth", async (orig) => ({
  ...(await orig<typeof import("@/lib/mcp/oauth")>()),
  consumeAuthorizationCode: (...a: unknown[]) => consume(...a),
  mintRefreshToken: (...a: unknown[]) => mintRefresh(...a),
  findAccessTokenForRefreshToken: (...a: unknown[]) => findForRefresh(...a),
  getOAuthClient: (...a: unknown[]) => getClient(...a),
  runRefreshGrant: (...a: unknown[]) => runRefresh(...a),
  registerOAuthClient: (...a: unknown[]) => register(...a),
  signInCodeStillThere: async () => true,
}));
// (ULM note: Engineer 2's file did not mock the failed-try counter, so every refused request reached a fake service client with no rpc.)
vi.mock("@/lib/mcp/auth-failure-limit", async (orig) => ({ ...(await orig<typeof import("@/lib/mcp/auth-failure-limit")>()), noteAuthFailure: async () => ({ limited: false as const }) }));
const createAccessToken = vi.fn();
vi.mock("@/lib/mcp/tokens", async (orig) => ({ ...(await orig<typeof import("@/lib/mcp/tokens")>()), createAccessToken: (...a: unknown[]) => createAccessToken(...a) }));

import { POST as TOKEN } from "@/app/api/mcp/oauth/token/route";
import { POST as REGISTER } from "@/app/api/mcp/oauth/register/route";

const form = (f: Record<string, string>) => new Request("https://ulm.example.com/api/mcp/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(f) });
beforeEach(() => {
  [isUserActive, consume, mintRefresh, findForRefresh, getClient, runRefresh, register, createAccessToken].forEach((m) => m.mockReset());
  isUserActive.mockResolvedValue(true);
  getClient.mockResolvedValue({ client_id: "ulm_client_a", client_name: "A", redirect_uris: [], created_at: "" });
  consume.mockResolvedValue({ ok: true, userId: "u1", scopes: ["read"], resource: null });
  createAccessToken.mockResolvedValue({ ok: true, message: "", token: "ulm_pat_T", status: { id: "tok1" } });
  mintRefresh.mockResolvedValue({ ok: true, refreshToken: "ulm_oauthrefresh_R" });
  findForRefresh.mockResolvedValue({ accessTokenId: "tok1", userId: "u1", clientId: "ulm_client_a" });
  runRefresh.mockResolvedValue({ outcome: "ok", accessToken: "ulm_pat_T2", refreshToken: "ulm_oauthrefresh_R2", accessTokenId: "tok2", scopes: ["read"] });
  register.mockResolvedValue({ ok: true, client: { client_id: "c" } });
});
connectorOnForTests();

describe("refresh grant", () => {
  it("a refresh token presented with ANOTHER client's client_id is refused and not spent", async () => {
    const r = await TOKEN(form({ grant_type: "refresh_token", refresh_token: "ulm_oauthrefresh_R", client_id: "ulm_client_other" }));
    expect(r.status).toBe(400);
    expect(runRefresh).not.toHaveBeenCalled();
  });
  it("a refresh without any client_id is refused", async () => {
    const r = await TOKEN(form({ grant_type: "refresh_token", refresh_token: "ulm_oauthrefresh_R" }));
    expect(r.status).toBe(400);
  });
  it("a person who has since been deleted or banned gets no new token", async () => {
    isUserActive.mockResolvedValue(false);
    const r = await TOKEN(form({ grant_type: "refresh_token", refresh_token: "ulm_oauthrefresh_R", client_id: "ulm_client_a" }));
    expect(r.status).toBe(400);
    expect(runRefresh).not.toHaveBeenCalled();
  });
  it("replay answers invalid_grant and says nothing that names a person or a token id", async () => {
    runRefresh.mockResolvedValue({ outcome: "reuse" });
    const r = await TOKEN(form({ grant_type: "refresh_token", refresh_token: "ulm_oauthrefresh_R", client_id: "ulm_client_a" }));
    const text = JSON.stringify(await r.json());
    expect(r.status).toBe(400);
    expect(text).not.toMatch(/u1|tok1/);
  });
});

describe("code exchange", () => {
  const ok = { grant_type: "authorization_code", code: "c", redirect_uri: "https://a.example/cb", client_id: "ulm_client_a", code_verifier: "v" };
  it("every token answer is no-store", async () => {
    const r = await TOKEN(form(ok));
    expect(r.status).toBe(200);
    expect(r.headers.get("cache-control") ?? "").toContain("no-store");
  });
  it("a failed exchange is no-store too", async () => {
    consume.mockResolvedValue({ ok: false, error: "invalid_grant", message: "x" });
    const r = await TOKEN(form(ok));
    expect(r.headers.get("cache-control") ?? "").toContain("no-store");
  });
  it("hands the code, redirect address, client and verifier to the single consume step as given (no defaults filled in)", async () => {
    await TOKEN(form(ok));
    expect(consume.mock.calls[0][1]).toEqual({ rawCode: "c", clientId: "ulm_client_a", redirectUri: "https://a.example/cb", codeVerifier: "v" });
  });
  it("the scopes given are the ones the code carried (never widened by the request)", async () => {
    await TOKEN(form({ ...ok, scope: "read write jobs" }));
    expect(createAccessToken.mock.calls[0][3]).toEqual(["read"]);
  });
  it("a deleted person does not get a token for a valid code", async () => {
    isUserActive.mockResolvedValue(false);
    const r = await TOKEN(form(ok));
    expect(r.status).toBe(400);
    expect(createAccessToken).not.toHaveBeenCalled();
  });
  it("a huge body is refused before it is parsed", async () => {
    const r = await TOKEN(form({ ...ok, junk: "x".repeat(2_000_000) }));
    expect([400, 413]).toContain(r.status);
    expect(consume).not.toHaveBeenCalled();
  });
  it("the answer carries no field that identifies the person", async () => {
    const body = await (await TOKEN(form(ok))).json();
    expect(JSON.stringify(body)).not.toMatch(/u1/);
  });
});

describe("registration", () => {
  const reg = (b: unknown, headers: Record<string, string> = {}) => new Request("https://ulm.example.com/api/mcp/oauth/register", { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(b) });
  it("the answer is no-store", async () => {
    const r = await REGISTER(reg({ redirect_uris: ["https://a.example/cb"] }));
    expect(r.headers.get("cache-control") ?? "").toContain("no-store");
  });
  it("a body of two megabytes is refused before it is stored", async () => {
    const r = await REGISTER(reg({ redirect_uris: ["https://a.example/cb"], client_name: "x".repeat(2_000_000) }));
    expect([400, 413]).toContain(r.status);
    expect(register).not.toHaveBeenCalled();
  });
  it("registration is not limited when the caller has no address header (the limit needs an address)", async () => {
    await REGISTER(reg({ redirect_uris: ["https://a.example/cb"] }));
    expect(register.mock.calls[0][2].ipHash).not.toBeNull();
  });
});

describe("what the registered address may look like (validated by the real validator)", () => {
  it.each([
    "https://user:pass@a.example/cb",
    "https://a.example/cb#frag",
    "https://a.example/" + "x".repeat(3000),
    "http://a.example/cb",
    "http://127.0.0.1.evil.example/cb",
    "http://localhost.evil.example/cb",
    "javascript:alert(1)",
    "claude://cb",
    "https:///cb",
    "//a.example/cb",
    "https://a.example\\cb",
    "https://a.example/cb\n",
    "https://a.example/\tcb",
  ])("%s is refused", async (u) => {
    const { validateClientRegistration } = await import("@/lib/mcp/oauth");
    expect(validateClientRegistration({ redirect_uris: [u] }).ok).toBe(false);
  });
  it.each(["https://claude.ai/api/mcp/auth_callback", "http://127.0.0.1:8080/cb", "http://localhost/cb", "http://[::1]:9/cb"])("%s is accepted", async (u) => {
    const { validateClientRegistration } = await import("@/lib/mcp/oauth");
    expect(validateClientRegistration({ redirect_uris: [u] }).ok).toBe(true);
  });
  it("a PKCE verifier is checked against its S256 challenge, not compared plain", async () => {
    const { verifyPkce } = await import("@/lib/mcp/oauth");
    const verifier = "v".repeat(50);
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    expect(verifyPkce(verifier, challenge)).toBe(true);
    expect(verifyPkce(challenge, challenge)).toBe(false);
    expect(verifyPkce("", "")).toBe(false);
  });
});
