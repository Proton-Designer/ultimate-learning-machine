// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { makeFakeMcpDb, type FakeMcpDb } from "./fake-mcp-tables";
import { installRefreshGrantEmulation } from "./fake-refresh-grant";
import { connectorOnForTests, TEST_CONNECTOR_ENV } from "./connector-env";

/**
 * No token, code, refresh token or key ever reaches a log. Every flow of the login part is run on an in-memory database
 * (including database failures, which are what the code logs) with every console method watched; the made-up secrets and the raw
 * values it hands out must not appear in anything written.
 */
let db: FakeMcpDb;
vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: vi.fn(() => db.client), serviceRoleConfigured: () => true }));
vi.mock("@/lib/mcp/active-user", () => ({ isUserActive: vi.fn(async () => true) }));

const oauth = await import("@/lib/mcp/oauth");
const tokens = await import("@/lib/mcp/tokens");
const { POST: tokenPOST } = await import("@/app/api/mcp/oauth/token/route");
const { POST: registerPOST } = await import("@/app/api/mcp/oauth/register/route");

const written: string[] = [];
const spies = () => (["log", "info", "warn", "error", "debug"] as const).map((m) => vi.spyOn(console, m).mockImplementation((...args: unknown[]) => void written.push(args.map((a) => (typeof a === "string" ? a : JSON.stringify(a))).join(" "))));

connectorOnForTests();
beforeEach(() => {
  written.length = 0;
  spies();
  db = makeFakeMcpDb({ mcp_access_tokens: [], mcp_oauth_refresh_tokens: [], mcp_oauth_clients: [], mcp_oauth_codes: [] });
  installRefreshGrantEmulation(db);
});
afterEach(() => vi.restoreAllMocks());

const form = (fields: Record<string, string>) =>
  new Request("https://ulm.example.com/api/mcp/oauth/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "x-forwarded-for": "203.0.113.5" }, body: new URLSearchParams(fields).toString() });

describe("nothing secret is ever logged", () => {
  it("through a whole successful flow and its failures", async () => {
    const secrets: string[] = [...Object.values(TEST_CONNECTOR_ENV).filter((v) => v.startsWith("made-up"))];

    const registered = await registerPOST(new Request("https://ulm.example.com/api/mcp/oauth/register", { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.5" }, body: JSON.stringify({ redirect_uris: ["https://app.example.com/cb"] }) }));
    const clientId = (await registered.json()).client_id as string;

    const minted = await tokens.createAccessToken(db.client, "user-1", "OAuth: x", ["read"], { clientKind: "mcp_oauth" });
    if (!minted.ok || !minted.token || !minted.status) throw new Error(minted.message);
    const rt = await oauth.mintRefreshToken(db.client, { accessTokenId: minted.status.id, clientId, userId: "user-1" });
    if (!rt.ok) throw new Error(rt.message);
    secrets.push(minted.token, rt.refreshToken);

    const code = await oauth.mintAuthorizationCode(db.client, { clientId, userId: "user-1", redirectUri: "https://app.example.com/cb", codeChallenge: "c", codeChallengeMethod: "S256", scopes: ["read"] });
    if (!code.ok) throw new Error(code.message);
    secrets.push(code.code);

    // good and bad token requests
    const refreshed = await tokenPOST(form({ grant_type: "refresh_token", refresh_token: rt.refreshToken, client_id: clientId }));
    const body = await refreshed.json();
    await tokenPOST(form({ grant_type: "refresh_token", refresh_token: rt.refreshToken, client_id: clientId })); // replay
    await tokenPOST(form({ grant_type: "authorization_code", code: code.code, redirect_uri: "https://app.example.com/cb", client_id: clientId, code_verifier: "wrong-verifier" }));
    await tokenPOST(form({ grant_type: "refresh_token", refresh_token: "ulm_oauthrefresh_never-issued", client_id: clientId }));
    secrets.push(body.access_token, body.refresh_token);

    // database failures are what the code logs: make every table call fail and run it all again
    db.failOn.add("mcp_oauth_codes:insert");
    db.failOn.add("mcp_oauth_codes:update");
    db.failOn.add("mcp_oauth_refresh_tokens:insert");
    db.failOn.add("mcp_oauth_clients:insert");
    db.failOn.add("mcp_oauth_clients:select");
    await oauth.mintAuthorizationCode(db.client, { clientId, userId: "user-1", redirectUri: "https://app.example.com/cb", codeChallenge: "c", codeChallengeMethod: "S256", scopes: ["read"] });
    await oauth.consumeAuthorizationCode(db.client, { rawCode: code.code, clientId, redirectUri: "https://app.example.com/cb", codeVerifier: "v" });
    await oauth.mintRefreshToken(db.client, { accessTokenId: minted.status.id, clientId, userId: "user-1" });
    await oauth.registerOAuthClient(db.client, { redirect_uris: ["https://app.example.com/cb"] });

    const everything = written.join("\n");
    expect(secrets.length).toBeGreaterThan(5);
    for (const secret of secrets) expect(everything, `a secret value (${secret.slice(0, 12)}...) was logged`).not.toContain(secret);
    expect(everything).not.toContain("203.0.113.5"); // nor a caller's address
  });
});
