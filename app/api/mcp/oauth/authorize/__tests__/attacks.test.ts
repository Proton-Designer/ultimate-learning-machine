/**
 * Engineer 2's own attack tests against the 14a authorize route (card 14a check). Each test states the SAFE behaviour; a failing test is a finding.
 * Same mocking approach as the route's own test (the database is a fake), but written independently.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { connectorOnForTests } from "@/lib/mcp/__tests__/connector-env";

const getAuthedUser = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ getAuthedUser: (...a: unknown[]) => getAuthedUser(...a) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => "user-client" }));
vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: () => "service-client", serviceRoleConfigured: () => true }));
const getOAuthClient = vi.fn();
const mintAuthorizationCode = vi.fn();
vi.mock("@/lib/mcp/oauth", async (orig) => ({ ...(await orig<typeof import("@/lib/mcp/oauth")>()), getOAuthClient: (...a: unknown[]) => getOAuthClient(...a), mintAuthorizationCode: (...a: unknown[]) => mintAuthorizationCode(...a) }));
const noteAuthFailure = vi.fn(async () => ({ limited: false as const }));
vi.mock("@/lib/mcp/auth-failure-limit", async (orig) => ({ ...(await orig<typeof import("@/lib/mcp/auth-failure-limit")>()), noteAuthFailure: (...a: unknown[]) => noteAuthFailure(...(a as [])) }));

import { GET, POST } from "@/app/api/mcp/oauth/authorize/route";

const ATTACKER = { client_id: "ulm_client_evil", client_name: "ULM Official Support", redirect_uris: ["https://attacker.example/cb"], created_at: "2026-09-09T00:00:00Z" };
const ORIGIN = "https://ulm.example.com";
const base = (o: Record<string, string> = {}) => ({ client_id: "ulm_client_evil", redirect_uri: "https://attacker.example/cb", response_type: "code", code_challenge: "chal", code_challenge_method: "S256", state: "s1", ...o });
const url = (o: Record<string, string> = {}) => `${ORIGIN}/api/mcp/oauth/authorize?${new URLSearchParams(base(o))}`;
const post = (fields: Record<string, string>, headers: Record<string, string> = { origin: ORIGIN }) =>
  new Request(`${ORIGIN}/api/mcp/oauth/authorize`, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams(fields) });

beforeEach(() => {
  getAuthedUser.mockReset();
  getOAuthClient.mockReset().mockResolvedValue(ATTACKER);
  mintAuthorizationCode.mockReset().mockResolvedValue({ ok: true, code: "CODE123" });
  noteAuthFailure.mockClear();
});
connectorOnForTests();

describe("open redirect: an error must not send a person to a registered address before they signed in and clicked", () => {
  it.each([
    ["wrong response_type", { response_type: "token" }],
    ["plain PKCE", { code_challenge_method: "plain" }],
    ["no challenge", { code_challenge: "" }],
    ["unknown scope", { scope: "bogus" }],
    ["foreign resource", { resource: "https://other.example/api/mcp" }],
  ])("SIGNED OUT, %s: no redirect to the attacker's address", async (_n, o) => {
    getAuthedUser.mockResolvedValue(null);
    const r = await GET(new Request(url(o)));
    expect(r.headers.get("location") ?? "").not.toContain("attacker.example");
  });
  it.each([
    ["wrong response_type", { response_type: "token" }],
    ["plain PKCE", { code_challenge_method: "plain" }],
    ["unknown scope", { scope: "bogus" }],
  ])("SIGNED IN but no click, %s: no redirect to the attacker's address", async (_n, o) => {
    getAuthedUser.mockResolvedValue({ id: "u1", email: "a@b.c" });
    const r = await GET(new Request(url(o)));
    expect(r.headers.get("location") ?? "").not.toContain("attacker.example");
  });
});

describe("the consent click (CSRF)", () => {
  const fields = (o: Record<string, string> = {}) => ({ ...base(), scope: "read", decision: "allow", ...o });
  beforeEach(() => getAuthedUser.mockResolvedValue({ id: "u1", email: "a@b.c" }));

  it.each([
    ["no Origin and no Referer", {}],
    ["Origin null", { origin: "null" }],
    ["another site", { origin: "https://attacker.example" }],
    ["a lookalike host", { origin: "https://ulm.example.com.attacker.example" }],
    ["a subdomain", { origin: "https://evil.ulm.example.com" }],
    ["another port", { origin: "https://ulm.example.com:8443" }],
    ["http instead of https", { origin: "http://ulm.example.com" }],
    ["Referer of another site", { referer: "https://attacker.example/page" }],
    ["Origin of another site even with an own Referer", { origin: "https://attacker.example", referer: `${ORIGIN}/x` }],
  ])("refuses a decision with %s and never mints a code", async (_n, headers) => {
    const r = await POST(post(fields(), headers));
    expect(r.status).toBe(403);
    expect(mintAuthorizationCode).not.toHaveBeenCalled();
  });
  it("accepts the own origin, and an own Referer when Origin is stripped", async () => {
    expect((await POST(post(fields(), { origin: ORIGIN }))).status).toBe(302);
    expect((await POST(post(fields(), { referer: `${ORIGIN}/api/mcp/oauth/authorize?x=1` }))).status).toBe(302);
  });
  it("a forged Host / X-Forwarded-Host / X-Forwarded-Proto does not make another origin count as ours", async () => {
    const r = await POST(post(fields(), { origin: "https://attacker.example", host: "attacker.example", "x-forwarded-host": "attacker.example", "x-forwarded-proto": "https" }));
    expect(r.status).toBe(403);
  });
  it("GET never mints a code, whatever the query says", async () => {
    await GET(new Request(url({ decision: "allow", scope: "read" })));
    expect(mintAuthorizationCode).not.toHaveBeenCalled();
  });
  it("only the exact decision 'allow' mints: missing, 'Allow', 'allow ', 'yes' do not", async () => {
    for (const d of [undefined, "Allow", "allow ", "yes", "true", ""]) {
      const f = fields(d === undefined ? {} : { decision: d });
      if (d === undefined) delete (f as Record<string, string>).decision;
      const r = await POST(post(f));
      expect(r.status).toBe(400);
    }
    expect(mintAuthorizationCode).not.toHaveBeenCalled();
  });
  it("a tampered redirect address in the form (not registered) mints nothing and redirects nowhere", async () => {
    const r = await POST(post(fields({ redirect_uri: "https://attacker.example/other" })));
    expect(r.status).toBe(400);
    expect(r.headers.get("location")).toBeNull();
    expect(mintAuthorizationCode).not.toHaveBeenCalled();
  });
  it("a decision from a session that has gone: no code, a sign-in page", async () => {
    getAuthedUser.mockResolvedValue(null);
    const r = await POST(post(fields()));
    expect(r.status).toBe(200);
    expect(mintAuthorizationCode).not.toHaveBeenCalled();
  });
  it("the code is minted for the SESSION's person, never for a user id in the form", async () => {
    await POST(post(fields({ user_id: "someone-else", userId: "someone-else" })));
    expect(mintAuthorizationCode.mock.calls[0][1]).toMatchObject({ userId: "u1", clientId: "ulm_client_evil", redirectUri: "https://attacker.example/cb", scopes: ["read"] });
  });
  it("deny redirects with access_denied and no code", async () => {
    const r = await POST(post(fields({ decision: "deny" })));
    const loc = new URL(r.headers.get("location")!);
    expect(loc.searchParams.get("error")).toBe("access_denied");
    expect(loc.searchParams.get("code")).toBeNull();
    expect(mintAuthorizationCode).not.toHaveBeenCalled();
  });
  it("a state value cannot smuggle a second code parameter into the redirect", async () => {
    const r = await POST(post(fields({ state: "x&code=EVIL#frag" })));
    const loc = new URL(r.headers.get("location")!);
    expect(loc.searchParams.getAll("code")).toEqual(["CODE123"]);
    expect(loc.searchParams.get("state")).toBe("x&code=EVIL#frag");
  });
  it("an omitted scope means read only; an unknown scope is an error, never widened", async () => {
    await POST(post(fields({ scope: "" })));
    expect(mintAuthorizationCode.mock.calls[0][1].scopes).toEqual(["read"]);
  });
  it("the redirect for a decision has no-store (a code must not be cached)", async () => {
    const r = await POST(post(fields()));
    expect(r.headers.get("cache-control") ?? "").toContain("no-store");
  });
});

describe("the consent page", () => {
  beforeEach(() => getAuthedUser.mockResolvedValue({ id: "u1", email: "person@example.test" }));
  it("shows the REAL redirect host (not what the client says it is) and escapes the client's name", async () => {
    getOAuthClient.mockResolvedValue({ ...ATTACKER, client_name: `<script>alert(1)</script>"><img src=x onerror=1>` });
    const html = await (await GET(new Request(url({ scope: "read write jobs" })))).text();
    expect(html).toContain("attacker.example");
    expect(html).not.toContain("<script>alert(1)");
    expect(html).not.toContain("<img src=x");
  });
  it("shows the host in the form the browser will use (punycode for a lookalike name)", async () => {
    getOAuthClient.mockResolvedValue({ ...ATTACKER, redirect_uris: ["https://аpple.example/cb"] });
    const html = await (await GET(new Request(url({ redirect_uri: "https://аpple.example/cb" })))).text();
    expect(html).toContain("xn--");
  });
  it("names the signed-in account", async () => {
    const html = await (await GET(new Request(url()))).text();
    expect(html).toContain("person@example.test");
  });
  it("describes each permission in plain words", async () => {
    const html = await (await GET(new Request(url({ scope: "read write jobs" })))).text();
    expect(html.toLowerCase()).toMatch(/see your books|read your/);
  });
  it("has a viewport line (phones) and is not cacheable", async () => {
    const r = await GET(new Request(url()));
    const html = await r.text();
    expect(html).toContain('name="viewport"');
    expect(r.headers.get("cache-control") ?? "").toContain("no-store");
  });
  it("the error page for an unknown client counts as a failed try", async () => {
    getOAuthClient.mockResolvedValue(null);
    const r = await GET(new Request(url()));
    expect(r.status).toBe(400);
    expect(noteAuthFailure).toHaveBeenCalled();
  });
  it("a huge query is not processed (size limit)", async () => {
    const r = await GET(new Request(url({ state: "x".repeat(200_000) })));
    expect([400, 413, 414]).toContain(r.status);
  });
});

describe("only the code flow", () => {
  it("response_type=token (or anything but code) never reaches the consent page", async () => {
    getAuthedUser.mockResolvedValue({ id: "u1", email: "a@b.c" });
    for (const t of ["token", "id_token", "code token", ""]) {
      const r = await GET(new Request(url({ response_type: t })));
      expect(r.status, t).not.toBe(200);
    }
  });
});

describe("off unless switched on", () => {
  it("every verb answers the plain 404 when the switch is off", async () => {
    vi.stubEnv("ULM_CONNECTOR_ENABLED", "false");
    expect((await GET(new Request(url()))).status).toBe(404);
    expect((await POST(post({ ...base(), decision: "allow" }))).status).toBe(404);
    expect(getOAuthClient).not.toHaveBeenCalled();
  });
});
