import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "../route";

afterEach(() => vi.unstubAllEnvs());

describe("the health address", () => {
  it("says only that the app is up, with no sign-in (it never looks at a session)", async () => {
    const res = GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
  });

  it("shows nothing else: the same body whatever the settings are, and no setting appears in it", async () => {
    const secret = "do-not-show-this-value-0123456789abcdef";
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", secret);
    vi.stubEnv("API_KEY_ENCRYPTION_SECRET", secret);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.example.test");
    const res = GET();
    const text = await res.text();
    expect(text).toBe('{"status":"ok"}');
    expect(text).not.toContain(secret);
    expect(text).not.toContain("example.test");
    expect([...res.headers.keys()].sort()).toEqual(["cache-control", "content-type"]);
  });

  it("is never kept by a cache", () => {
    expect(GET().headers.get("cache-control")).toBe("no-store");
  });
});
