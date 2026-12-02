import { describe, expect, it, vi, beforeEach } from "vitest";
import { connectorOnForTests } from "@/lib/mcp/__tests__/connector-env";

const getAuthedUser = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ getAuthedUser: (...args: unknown[]) => getAuthedUser(...args) }));

const createClient = vi.fn(async () => "user-client-marker");
vi.mock("@/lib/supabase/server", () => ({ createClient: () => createClient() }));

vi.mock("@/lib/supabase/service-role", () => ({ createServiceRoleClient: vi.fn(() => "service-client-marker"), serviceRoleConfigured: () => true }));
const noteAuthFailure = vi.fn(async (..._a: unknown[]) => ({ limited: false as const }));
vi.mock("@/lib/mcp/auth-failure-limit", async (importActual) => ({ ...(await importActual<typeof import("@/lib/mcp/auth-failure-limit")>()), noteAuthFailure: (...a: unknown[]) => noteAuthFailure(...a) }));

const getOAuthClient = vi.fn();
const mintAuthorizationCode = vi.fn();
vi.mock("@/lib/mcp/oauth", async (importActual) => {
  const actual = await importActual<typeof import("@/lib/mcp/oauth")>();
  return {
    ...actual,
    getOAuthClient: (...args: unknown[]) => getOAuthClient(...args),
    mintAuthorizationCode: (...args: unknown[]) => mintAuthorizationCode(...args),
  };
});

import { GET, POST } from "../route";

const REGISTERED_CLIENT = {
  client_id: "ulm_client_abc",
  client_name: "Claude",
  redirect_uris: ["https://claude.ai/api/mcp/auth_callback"],
  created_at: "2026-09-09T00:00:00Z",
};

function authorizeUrl(overrides: Record<string, string> = {}) {
  const params = new URLSearchParams({
    client_id: "ulm_client_abc",
    redirect_uri: "https://claude.ai/api/mcp/auth_callback",
    response_type: "code",
    code_challenge: "a-real-challenge-value",
    code_challenge_method: "S256",
    state: "xyz",
    ...overrides,
  });
  return `https://ulm.example.com/api/mcp/oauth/authorize?${params.toString()}`;
}

beforeEach(() => {
  getAuthedUser.mockReset();
  getOAuthClient.mockReset();
  mintAuthorizationCode.mockReset();
  getOAuthClient.mockResolvedValue(REGISTERED_CLIENT);
});

connectorOnForTests();

describe("GET /api/mcp/oauth/authorize", () => {
  it("shows an error page (not a redirect) for an unknown client_id — never trust an unregistered redirect_uri", async () => {
    getOAuthClient.mockResolvedValueOnce(null);
    const response = await GET(new Request(authorizeUrl()));
    expect(response.status).toBe(400);
    expect(response.headers.get("content-type")).toContain("text/html");
  });

  it.each([
    "https://claude.ai/api/mcp/auth_callback/",
    "https://claude.ai/api/mcp/auth_callback/extra",
    "https://claude.ai/api/mcp/auth_callback?x=1",
    "https://claude.ai/api/mcp/auth_callback#frag",
    "https://claude.ai:8443/api/mcp/auth_callback",
    "http://claude.ai/api/mcp/auth_callback",
    "https://CLAUDE.ai/api/mcp/auth_callback",
    "https://claude.ai/api/mcp/auth_callbac",
    "https://claude.ai.evil.example.com/api/mcp/auth_callback",
    "https://user@claude.ai/api/mcp/auth_callback",
    "https://claude.ai/api/mcp/Auth_Callback",
  ])("the redirect address must match a registered one EXACTLY: %s is refused with an error page, never a redirect", async (near) => {
    const response = await GET(new Request(authorizeUrl({ redirect_uri: near })));
    expect(response.status).toBe(400);
    expect(response.headers.get("location")).toBeNull();
  });

  it("an exact match of the registered address is accepted (control for the near misses)", async () => {
    getAuthedUser.mockResolvedValue({ id: "user-1", email: "a@b.com" });
    const response = await GET(new Request(authorizeUrl()));
    expect(response.status).toBe(200);
  });

  it.each([{ code_challenge_method: "plain" }, { code_challenge_method: "s256" }, { code_challenge_method: "" }])("PKCE with S256 is required: %j is an error page, no consent page, no redirect", async (override) => {
    getAuthedUser.mockResolvedValue({ id: "user-1", email: "a@b.com" });
    const response = await GET(new Request(authorizeUrl(override)));
    expect(response.status).toBe(400);
    expect(response.headers.get("location")).toBeNull();
  });

  it("PKCE is required: a request with no code_challenge is an error page, not a redirect", async () => {
    getAuthedUser.mockResolvedValue({ id: "user-1", email: "a@b.com" });
    const url = new URL(authorizeUrl());
    url.searchParams.delete("code_challenge");
    const response = await GET(new Request(url.toString()));
    expect(response.status).toBe(400);
    expect(response.headers.get("location")).toBeNull();
  });

  it("the consent page shows the REAL redirect host from the registration, not the name the app gave itself", async () => {
    getAuthedUser.mockResolvedValue({ id: "user-1", email: "a@b.com" });
    getOAuthClient.mockResolvedValue({ ...REGISTERED_CLIENT, client_name: "Totally Trusted Bank claude.ai" });
    const page = await (await GET(new Request(authorizeUrl()))).text();
    expect(page).toContain("<strong>claude.ai</strong>");
  });

  it("the consent page is shown only with a signed-in person, and asks for a click (no code is minted by a GET)", async () => {
    getAuthedUser.mockResolvedValue({ id: "user-1", email: "a@b.com" });
    const response = await GET(new Request(authorizeUrl()));
    expect(response.status).toBe(200);
    expect(mintAuthorizationCode).not.toHaveBeenCalled();
    expect(await response.text()).toContain('name="decision" value="allow"');
    getAuthedUser.mockResolvedValue(null);
    const signedOut = await (await GET(new Request(authorizeUrl()))).text();
    expect(signedOut).not.toContain('value="allow"');
  });

  it("shows an error page (not a redirect) when redirect_uri isn't one of the client's registered URIs", async () => {
    const response = await GET(new Request(authorizeUrl({ redirect_uri: "https://evil.example.com/cb" })));
    expect(response.status).toBe(400);
    const body = await response.text();
    expect(body).not.toContain("evil.example.com");
  });

  it.each([
    ["PKCE method plain", { code_challenge_method: "plain" }],
    ["response_type token", { response_type: "token" }],
    ["an unknown scope", { scope: "read admin" }],
    ["a foreign resource", { resource: "https://evil.example.com/api/mcp" }],
  ])("%s: the error is an error PAGE, never a redirect to the registered address (no open redirect, signed in or not)", async (_n, override) => {
    for (const user of [null, { id: "user-1", email: "a@b.com" }]) {
      getAuthedUser.mockResolvedValue(user);
      const response = await GET(new Request(authorizeUrl(override)));
      expect(response.status).toBe(400);
      expect(response.headers.get("location")).toBeNull();
      expect(response.headers.get("content-type")).toContain("text/html");
      expect(await response.text()).not.toContain("claude.ai");
    }
  });

  it("shows a login-required page when there is no session, never auto-approving", async () => {
    getAuthedUser.mockResolvedValueOnce(null);
    const response = await GET(new Request(authorizeUrl()));
    const body = await response.text();
    expect(body).toContain("Sign in");
    expect(mintAuthorizationCode).not.toHaveBeenCalled();
  });

  it("shows the consent page, naming the real client and redirect host, when a session exists", async () => {
    getAuthedUser.mockResolvedValueOnce({ id: "user-1", email: "a@b.com" });
    const response = await GET(new Request(authorizeUrl()));
    const body = await response.text();
    expect(body).toContain("Claude");
    expect(body).toContain("claude.ai");
    expect(mintAuthorizationCode).not.toHaveBeenCalled();
  });
});

describe("POST /api/mcp/oauth/authorize", () => {
  function formRequest(fields: Record<string, string>, extraHeaders: Record<string, string> = {}) {
    const body = new URLSearchParams(fields);
    return new Request("https://ulm.example.com/api/mcp/oauth/authorize", {
      method: "POST",
      // P4-13: the consent POST requires a same-origin Origin header (a real browser form submit sends one).
      headers: { "content-type": "application/x-www-form-urlencoded", origin: "https://ulm.example.com", ...extraHeaders },
      body: body.toString(),
    });
  }

  const baseFields = {
    client_id: "ulm_client_abc",
    redirect_uri: "https://claude.ai/api/mcp/auth_callback",
    response_type: "code",
    code_challenge: "a-real-challenge-value",
    code_challenge_method: "S256",
    state: "xyz",
    scope: "read write",
  };

  it("a 'deny' decision redirects with access_denied and mints NO code", async () => {
    getAuthedUser.mockResolvedValueOnce({ id: "user-1", email: "a@b.com" });
    const response = await POST(formRequest({ ...baseFields, decision: "deny" }));
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get("location")!);
    expect(location.searchParams.get("error")).toBe("access_denied");
    expect(mintAuthorizationCode).not.toHaveBeenCalled();
  });

  it("an 'allow' decision mints a code and redirects with it, using the user's OWN per-request client (not service-role)", async () => {
    getAuthedUser.mockResolvedValue({ id: "user-1", email: "a@b.com" });
    mintAuthorizationCode.mockResolvedValueOnce({ ok: true, code: "ulm_oauthcode_abc" });

    const response = await POST(formRequest({ ...baseFields, decision: "allow" }));

    expect(mintAuthorizationCode).toHaveBeenCalledWith(
      "user-client-marker",
      expect.objectContaining({ clientId: "ulm_client_abc", userId: "user-1", scopes: ["read", "write"] })
    );
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get("location")!);
    expect(location.searchParams.get("code")).toBe("ulm_oauthcode_abc");
    expect(location.searchParams.get("state")).toBe("xyz");
  });

  it("re-checks the session immediately before minting — a session that vanished between GET and POST does not get a code", async () => {
    getAuthedUser.mockResolvedValueOnce(null);
    const response = await POST(formRequest({ ...baseFields, decision: "allow" }));
    const body = await response.text();
    expect(body).toContain("Sign in");
    expect(mintAuthorizationCode).not.toHaveBeenCalled();
  });

  it("rejects a tampered redirect_uri in the form body, the same as GET would", async () => {
    getAuthedUser.mockResolvedValueOnce({ id: "user-1", email: "a@b.com" });
    const response = await POST(formRequest({ ...baseFields, redirect_uri: "https://evil.example.com/cb", decision: "allow" }));
    expect(response.status).toBe(400);
    expect(mintAuthorizationCode).not.toHaveBeenCalled();
  });

  it("rejects a missing/garbage decision value", async () => {
    getAuthedUser.mockResolvedValueOnce({ id: "user-1", email: "a@b.com" });
    const response = await POST(formRequest({ ...baseFields, decision: "maybe" }));
    expect(response.status).toBe(400);
    expect(mintAuthorizationCode).not.toHaveBeenCalled();
  });
});

describe("P4-13 authorize hardening", () => {
  function post(fields: Record<string, string>, headers: Record<string, string>) {
    return POST(
      new Request("https://ulm.example.com/api/mcp/oauth/authorize", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
        body: new URLSearchParams(fields).toString(),
      }),
    );
  }
  const fields = {
    client_id: "ulm_client_abc",
    redirect_uri: "https://claude.ai/api/mcp/auth_callback",
    response_type: "code",
    code_challenge: "a-real-challenge-value",
    code_challenge_method: "S256",
    state: "xyz",
    scope: "read write",
    decision: "allow",
  };

  it("login-required page links to /login?next=<this authorize URL> (GET)", async () => {
    getAuthedUser.mockResolvedValueOnce(null);
    const response = await GET(new Request(authorizeUrl()));
    const body = await response.text();
    const href = /href="([^"]+)"/.exec(body)![1].replace(/&amp;/g, "&");
    const login = new URL(href, "https://ulm.example.com");
    expect(login.pathname).toBe("/login");
    const next = login.searchParams.get("next")!;
    expect(next.startsWith("/api/mcp/oauth/authorize?")).toBe(true);
    expect(new URLSearchParams(next.split("?")[1]).get("client_id")).toBe("ulm_client_abc");
    expect(new URLSearchParams(next.split("?")[1]).get("state")).toBe("xyz");
  });

  it("login-required page after a POST links back to the GET authorize URL, without the decision", async () => {
    getAuthedUser.mockResolvedValueOnce(null);
    const response = await post(fields, { origin: "https://ulm.example.com" });
    const href = /href="([^"]+)"/.exec(await response.text())![1].replace(/&amp;/g, "&");
    const next = new URL(href, "https://ulm.example.com").searchParams.get("next")!;
    expect(next.startsWith("/api/mcp/oauth/authorize?")).toBe(true);
    expect(next).not.toContain("decision");
  });

  it("an omitted scope defaults to READ only, and the consent page says so", async () => {
    getAuthedUser.mockResolvedValue({ id: "user-1", email: "a@b.com" });
    const url = new URL(authorizeUrl());
    url.searchParams.delete("scope");
    const page = await (await GET(new Request(url.toString()))).text();
    expect(page).toContain('name="scope" value="read"');

    mintAuthorizationCode.mockResolvedValueOnce({ ok: true, code: "c" });
    const { scope: _omit, ...noScope } = fields;
    void _omit;
    await post(noScope, { origin: "https://ulm.example.com" });
    expect(mintAuthorizationCode).toHaveBeenCalledWith("user-client-marker", expect.objectContaining({ scopes: ["read"] }));
  });

  it("an explicit 'read write' scope is still honoured", async () => {
    getAuthedUser.mockResolvedValue({ id: "user-1", email: "a@b.com" });
    mintAuthorizationCode.mockResolvedValueOnce({ ok: true, code: "c" });
    await post(fields, { origin: "https://ulm.example.com" });
    expect(mintAuthorizationCode).toHaveBeenCalledWith("user-client-marker", expect.objectContaining({ scopes: ["read", "write"] }));
  });

  it("a resource that is not this server's /api/mcp is refused with an error page", async () => {
    getAuthedUser.mockResolvedValue({ id: "user-1", email: "a@b.com" });
    for (const bad of ["https://evil.example.com/api/mcp", "https://ulm.example.com/api/other", "https://ulm.example.com/api/mcp?x=1", "not a url"]) {
      const response = await GET(new Request(authorizeUrl({ resource: bad })));
      expect(response.status, bad).toBe(400);
      expect(response.headers.get("location"), bad).toBeNull();
    }
    expect(mintAuthorizationCode).not.toHaveBeenCalled();
  });

  it("the correct resource (with or without a trailing slash) is accepted", async () => {
    getAuthedUser.mockResolvedValue({ id: "user-1", email: "a@b.com" });
    for (const good of ["https://ulm.example.com/api/mcp", "https://ulm.example.com/api/mcp/"]) {
      const response = await GET(new Request(authorizeUrl({ resource: good })));
      expect(response.status, good).toBe(200);
    }
  });

  it("the consent POST is refused (403, no code) without an Origin/Referer, or from another origin", async () => {
    getAuthedUser.mockResolvedValue({ id: "user-1", email: "a@b.com" });
    const cases: Record<string, string>[] = [{}, { origin: "https://evil.example.com" }, { origin: "null" }, { referer: "https://evil.example.com/page" }];
    for (const headers of cases) {
      const response = await post(fields, headers);
      expect(response.status, JSON.stringify(headers)).toBe(403);
    }
    expect(mintAuthorizationCode).not.toHaveBeenCalled();
  });

  it("a forged Host / X-Forwarded-Host / X-Forwarded-Proto does not make another origin count as ours", async () => {
    getAuthedUser.mockResolvedValue({ id: "user-1", email: "a@b.com" });
    const forged = new Request("https://evil.example.com/api/mcp/oauth/authorize", {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin: "https://evil.example.com",
        host: "evil.example.com",
        "x-forwarded-host": "evil.example.com",
        "x-forwarded-proto": "https",
      },
      body: new URLSearchParams(fields).toString(),
    });
    const response = await POST(forged);
    expect(response.status).toBe(403);
    expect(mintAuthorizationCode).not.toHaveBeenCalled();
  });

  it("the request's own address does not count either: only the fixed public address does", async () => {
    getAuthedUser.mockResolvedValue({ id: "user-1", email: "a@b.com" });
    const internal = new Request("http://internal-host:3000/api/mcp/oauth/authorize", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", origin: "http://internal-host:3000" },
      body: new URLSearchParams(fields).toString(),
    });
    expect((await POST(internal)).status).toBe(403);
    expect(mintAuthorizationCode).not.toHaveBeenCalled();
  });

  it("a same-origin Referer is accepted when Origin is absent", async () => {
    getAuthedUser.mockResolvedValue({ id: "user-1", email: "a@b.com" });
    mintAuthorizationCode.mockResolvedValueOnce({ ok: true, code: "c" });
    const response = await post(fields, { referer: "https://ulm.example.com/api/mcp/oauth/authorize?client_id=x" });
    expect(response.status).toBe(302);
    expect(mintAuthorizationCode).toHaveBeenCalled();
  });
});

describe("authorize: never cached, limited, and honest about who and what", () => {
  const fieldsFor = (decision: string) => ({ client_id: "ulm_client_abc", redirect_uri: "https://claude.ai/api/mcp/auth_callback", response_type: "code", code_challenge: "a-real-challenge-value", code_challenge_method: "S256", scope: "read", state: "xyz", decision });
  const postForm = (fields: Record<string, string>, extra: Record<string, string> = {}) =>
    new Request("https://ulm.example.com/api/mcp/oauth/authorize", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", origin: "https://ulm.example.com", ...extra }, body: new URLSearchParams(fields).toString() });

  it("every page and redirect carries Cache-Control: no-store: the consent page, the login page, error pages, the code redirect, the deny redirect", async () => {
    getAuthedUser.mockResolvedValue({ id: "user-1", email: "a@b.com" });
    mintAuthorizationCode.mockResolvedValue({ ok: true, code: "the-code" });
    const responses = [
      await GET(new Request(authorizeUrl())),
      await GET(new Request(authorizeUrl({ client_id: "" }))),
      await GET(new Request(authorizeUrl({ code_challenge_method: "plain" }))),
      await POST(postForm(fieldsFor("allow"))),
      await POST(postForm(fieldsFor("deny"))),
      await POST(postForm(fieldsFor("allow"), { origin: "https://evil.example.com" })),
    ];
    getAuthedUser.mockResolvedValue(null);
    responses.push(await GET(new Request(authorizeUrl())));
    for (const r of responses) {
      expect(r.headers.get("cache-control")).toBe("no-store");
      expect(r.headers.get("pragma")).toBe("no-cache");
    }
    expect(responses[3].headers.get("location")).toContain("code=the-code");
  });

  it("the consent page names the signed-in account and each permission in plain words", async () => {
    getAuthedUser.mockResolvedValue({ id: "user-1", email: "me@example.com" });
    const page = await (await GET(new Request(authorizeUrl({ scope: "read write jobs" })))).text();
    expect(page).toContain("<strong>me@example.com</strong>");
    expect(page).toContain("See your books, lessons, cards and reviews");
    expect(page).toContain("Change them");
    expect(page).toContain("Do AI work on your books");
    expect(page).toContain('name="viewport"');
  });

  it("a consent POST over the size limit is refused (413) before it is parsed", async () => {
    getAuthedUser.mockResolvedValue({ id: "user-1", email: "a@b.com" });
    const big = new Request("https://ulm.example.com/api/mcp/oauth/authorize", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", origin: "https://ulm.example.com" }, body: "decision=allow&state=" + "x".repeat(40_000) });
    const res = await POST(big);
    expect(res.status).toBe(413);
    expect(mintAuthorizationCode).not.toHaveBeenCalled();
  });

  it("a consent POST is only an Allow when it is exactly Allow, and Deny redirects to the registered address only after a click", async () => {
    getAuthedUser.mockResolvedValue({ id: "user-1", email: "a@b.com" });
    const deny = await POST(postForm(fieldsFor("deny")));
    expect(deny.status).toBe(302);
    expect(new URL(deny.headers.get("location")!).searchParams.get("error")).toBe("access_denied");
    expect((await POST(postForm(fieldsFor("ALLOW")))).status).toBe(400);
    expect(mintAuthorizationCode).not.toHaveBeenCalled();
  });
});
