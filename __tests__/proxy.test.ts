import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { AuthApiError, AuthRetryableFetchError, AuthSessionMissingError } from "@supabase/supabase-js";

const getClaims = vi.fn();
let cookiesToSetOnRefresh: { name: string; value: string }[] = [];

vi.mock("@supabase/ssr", () => ({
  createServerClient: (_u: string, _k: string, opts: { cookies: { setAll: (c: unknown[]) => void } }) => ({
    auth: {
      getClaims: async () => {
        if (cookiesToSetOnRefresh.length) opts.cookies.setAll(cookiesToSetOnRefresh.map((c) => ({ ...c, options: {} })));
        return getClaims();
      },
    },
  }),
}));

import { proxy, config } from "../proxy";

const signedIn = () => getClaims.mockResolvedValue({ data: { claims: { sub: "user-a" } }, error: null });
const signedOut = () => getClaims.mockResolvedValue({ data: null, error: null });
const req = (path: string) => new NextRequest(new URL(path, "https://app.example.test"));

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.example.test");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key-for-tests");
  getClaims.mockReset();
  cookiesToSetOnRefresh = [];
});

describe("signed out", () => {
  beforeEach(signedOut);

  it.each(["/home", "/reset-password", "/books/1", "/anything-else", "/settings", "/sw.js/x", "/a/sw.js"])("redirects private page %s to /login", async (path) => {
    const res = await proxy(req(path));
    expect(res.status).toBe(307);
    const to = new URL(res.headers.get("location")!);
    expect(to.origin).toBe("https://app.example.test");
    expect(to.pathname).toBe("/login");
    expect(to.searchParams.get("next")).toBe(path);
  });

  it("keeps the query string of the page they wanted", async () => {
    const res = await proxy(req("/home?tab=2"));
    expect(new URL(res.headers.get("location")!).searchParams.get("next")).toBe("/home?tab=2");
  });

  it.each(["/api/books", "/api/self-mastery/ingestion", "/api/self-mastery/ingestion/step/extra", "/api"])("answers private API %s with 401 JSON, not a redirect", async (path) => {
    const res = await proxy(req(path));
    expect(res.status).toBe(401);
    expect(res.headers.get("location")).toBeNull();
    expect(await res.json()).toEqual({ error: "unauthorized" });
  });

  it.each(["/", "/login", "/signup", "/forgot-password", "/auth/confirm", "/api/health"])("lets the public path %s through", async (path) => {
    const res = await proxy(req(path));
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
  });

  it.each(["/api/health/", "/api/health/details", "/api/healthz", "/api/Health"])("keeps a lookalike of the health address, %s, private", async (path) => {
    signedOut();
    const res = await proxy(req(path));
    expect(res.status).not.toBe(200);
  });

  it.each(["/.well-known/oauth-authorization-server", "/.well-known/oauth-protected-resource", "/api/mcp/oauth/register", "/api/mcp/oauth/token", "/api/mcp/oauth/authorize", "/api/mcp"])(
    "lets the connector sign-in path %s through with no session (each handler is its own wall)",
    async (path) => {
      signedOut();
      const res = await proxy(req(path));
      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    },
  );

  it.each(["/api/mcp/", "/api/mcpx", "/api/mcp/x", "/api/mcp/oauth/token/x", "/api/mcp/oauth/authorize/x", "/api/mcp/oauth/revoke", "/api/mcp/OAUTH/token"])(
    "keeps %s, near the connector's open paths, private: 401 with no session",
    async (path) => {
      signedOut();
      const res = await proxy(req(path));
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ error: "unauthorized" });
    },
  );

  it.each(["/.well-known/oauth-authorization-server/x", "/.well-known/anything", "/.well-known/oauth-authorization-server/"])(
    "keeps the page-like path %s private: sent to sign in when there is no session",
    async (path) => {
      signedOut();
      const res = await proxy(req(path));
      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toContain("/login");
    },
  );

  it("treats a lookalike of a public path as private", async () => {
    const res = await proxy(req("/login/"));
    expect(res.status).toBe(307);
  });

  it("treats an unverifiable session (error from the auth check) as signed out", async () => {
    getClaims.mockResolvedValue({ data: null, error: { message: "bad jwt" } });
    const res = await proxy(req("/home"));
    expect(res.status).toBe(307);
  });

  it("treats claims without a subject as signed out", async () => {
    getClaims.mockResolvedValue({ data: { claims: {} }, error: null });
    expect((await proxy(req("/home"))).status).toBe(307);
    getClaims.mockResolvedValue({ data: { claims: { sub: "" } }, error: null });
    expect((await proxy(req("/api/x"))).status).toBe(401);
  });
});

describe("signed in", () => {
  beforeEach(signedIn);

  it.each(["/home", "/reset-password", "/api/books", "/"])("lets %s through", async (path) => {
    const res = await proxy(req(path));
    expect(res.status).toBe(200);
    expect(res.headers.get("location")).toBeNull();
  });

  it.each(["/login", "/signup", "/forgot-password"])("sends %s to /home", async (path) => {
    const res = await proxy(req(path));
    expect(res.status).toBe(307);
    expect(new URL(res.headers.get("location")!).pathname).toBe("/home");
  });

  it("does not bounce the emailed-link landing page", async () => {
    expect((await proxy(req("/auth/confirm"))).status).toBe(200);
  });
});

describe("refreshed session cookies", () => {
  it("survive on a redirect", async () => {
    signedOut();
    cookiesToSetOnRefresh = [{ name: "sb-token", value: "fresh" }];
    const res = await proxy(req("/home"));
    expect(res.status).toBe(307);
    expect(res.cookies.get("sb-token")?.value).toBe("fresh");
  });

  it("survive on a 401", async () => {
    signedOut();
    cookiesToSetOnRefresh = [{ name: "sb-token", value: "fresh" }];
    const res = await proxy(req("/api/x"));
    expect(res.status).toBe(401);
    expect(res.cookies.get("sb-token")?.value).toBe("fresh");
  });
});

describe("the auth service or database is down (P9): closed, and honest about it", () => {
  const outages: [string, unknown][] = [
    ["a network failure", { data: null, error: new AuthRetryableFetchError("fetch failed", 0) }],
    ["a 503", { data: null, error: new AuthRetryableFetchError("unavailable", 503) }],
    ["a 500 (database down)", { data: null, error: new AuthApiError("unexpected failure", 500, "unexpected_failure") }],
  ];

  it.each(outages)("answers a private page with a 503 'can't be reached' page for %s, not the sign-in page", async (_n, result) => {
    getClaims.mockResolvedValue(result);
    const res = await proxy(req("/library?tab=2"));
    expect(res.status).toBe(503);
    expect(res.headers.get("location")).toBeNull();
    expect(res.headers.get("content-type")).toMatch(/text\/html/);
    expect(res.headers.get("cache-control")).toMatch(/no-store/);
    const html = await res.text();
    expect(html).toContain("ULM can&#39;t be reached right now");
    expect(html).toContain("Try again");
    expect(html).not.toMatch(/Sign in|Create an account/);
    // The retry link goes back to the same address and carries nothing from the request.
    expect(html).toContain('href=""');
  });

  it.each(outages)("answers a private API with 503 JSON (never 401, never the data) for %s", async (_n, result) => {
    getClaims.mockResolvedValue(result);
    const res = await proxy(req("/api/books"));
    expect(res.status).toBe(503);
    expect(res.headers.get("retry-after")).toBeTruthy();
    expect(res.headers.get("cache-control")).toMatch(/no-store/);
    expect(await res.json()).toEqual({ error: "unavailable" });
  });

  it("never lets a private path through while the service is down, whatever the path", async () => {
    getClaims.mockResolvedValue(outages[0][1]);
    for (const path of ["/home", "/settings", "/library/abc", "/read/x", "/reset-password", "/api/x", "/api/mcpx", "/.well-known/other", "/anything-else"]) {
      const res = await proxy(req(path));
      expect(res.status, path).toBe(503);
    }
  });

  it("does not clear or change the session cookie when the service is down (the person is still signed in)", async () => {
    cookiesToSetOnRefresh = [];
    getClaims.mockResolvedValue(outages[0][1]);
    const res = await proxy(req("/library"));
    expect(res.headers.get("set-cookie")).toBeNull();
  });

  it("carries the session cookies that were refreshed just before the failure (15d point 6): the browser must not keep the old refresh token", async () => {
    cookiesToSetOnRefresh = [{ name: "sb-token", value: "fresh" }];
    getClaims.mockResolvedValue(outages[0][1]);
    const page = await proxy(req("/library"));
    expect(page.status).toBe(503);
    expect(page.cookies.get("sb-token")?.value).toBe("fresh");
    const api = await proxy(req("/api/books"));
    expect(api.status).toBe(503);
    expect(api.cookies.get("sb-token")?.value).toBe("fresh");
  });

  it("and sets no cookie at all when nothing was refreshed", async () => {
    cookiesToSetOnRefresh = [];
    getClaims.mockResolvedValue(outages[0][1]);
    for (const path of ["/library", "/api/books"]) {
      const res = await proxy(req(path));
      expect(res.cookies.getAll()).toEqual([]);
      expect(res.headers.get("set-cookie")).toBeNull();
    }
  });

  it("still lets the public pages through (they hold nothing private)", async () => {
    getClaims.mockResolvedValue(outages[0][1]);
    for (const path of ["/", "/login", "/signup", "/forgot-password", "/api/health"]) {
      const res = await proxy(req(path));
      expect(res.status, path).toBe(200);
    }
  });

  it("does not echo the address, the query or any error text into the page", async () => {
    getClaims.mockResolvedValue({ data: null, error: new AuthRetryableFetchError("ECONNREFUSED 10.0.0.5:5432 secret", 0) });
    const html = await (await proxy(req("/library?x=%3Cscript%3Ealert(1)%3C/script%3E"))).text();
    expect(html).not.toMatch(/ECONNREFUSED|10\.0\.0\.5|secret|<script>alert|alert\(1\)/);
  });

  it("still sends an INVALID or EXPIRED session to sign-in (not to the outage page)", async () => {
    for (const error of [
      new AuthApiError("invalid JWT", 400, "bad_jwt"),
      new AuthApiError("Session expired", 401, "session_expired"),
      new AuthApiError("Invalid Refresh Token", 400, "refresh_token_not_found"),
      new AuthSessionMissingError(),
    ]) {
      getClaims.mockResolvedValue({ data: null, error });
      const page = await proxy(req("/library"));
      expect(page.status).toBe(307);
      expect(new URL(page.headers.get("location")!).pathname).toBe("/login");
      const api = await proxy(req("/api/books"));
      expect(api.status).toBe(401);
    }
  });

  it("treats a THROWN network failure the same way (closed, 503)", async () => {
    getClaims.mockImplementation(() => {
      throw new TypeError("fetch failed");
    });
    expect((await proxy(req("/library"))).status).toBe(503);
    expect((await proxy(req("/api/x"))).status).toBe(503);
  });

  it("a signed-in person is not bounced home from /login while the service is down", async () => {
    getClaims.mockResolvedValue(outages[0][1]);
    const res = await proxy(req("/login"));
    expect(res.status).toBe(200);
  });
});

describe("matcher", () => {
  const pattern = new RegExp(`^${config.matcher[0]}$`);
  it("lets the service worker script through by its exact path only (a signed-out browser can still check it for a new version)", () => {
    expect(pattern.test("/sw.js")).toBe(false);
    for (const p of ["/sw.js/x", "/sw.jsx", "/sw.js.map", "/a/sw.js", "/api/sw.js", "/settings", "/SW.js", "/sw", "/sw.js/"]) {
      expect(pattern.test(p), p).toBe(true);
    }
  });
  it("covers pages and API routes", () => {
    for (const p of ["/", "/home", "/api/books", "/api/self-mastery/ingestion/step", "/auth/confirm"]) {
      expect(pattern.test(p)).toBe(true);
    }
  });
  it("skips only Next's static files and image/metadata files", () => {
    for (const p of ["/_next/static/chunk.js", "/_next/image", "/favicon.ico", "/logo.png", "/robots.txt"]) {
      expect(pattern.test(p)).toBe(false);
    }
  });
});
