import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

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
