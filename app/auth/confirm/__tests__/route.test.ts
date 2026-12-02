import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const verifyOtp = vi.fn();
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { verifyOtp } }) }));

import { GET } from "../route";

const call = (qs: string) => GET(new NextRequest(new URL(`/auth/confirm?${qs}`, "https://app.example.test")));
const where = (res: Response) => new URL(res.headers.get("location")!);

beforeEach(() => verifyOtp.mockReset());

describe("emailed link landing", () => {
  it("signs in and sends a recovery link to the reset page", async () => {
    verifyOtp.mockResolvedValue({ error: null });
    const res = await call("token_hash=abc&type=recovery");
    expect(verifyOtp).toHaveBeenCalledWith({ type: "recovery", token_hash: "abc" });
    expect(where(res).pathname).toBe("/reset-password");
  });

  it("sends a confirm-account link home", async () => {
    verifyOtp.mockResolvedValue({ error: null });
    expect(where(await call("token_hash=abc&type=signup")).pathname).toBe("/home");
    expect(where(await call("token_hash=abc&type=email")).pathname).toBe("/home");
  });

  it("follows a same-site next path", async () => {
    verifyOtp.mockResolvedValue({ error: null });
    const to = where(await call("token_hash=abc&type=email&next=%2Fbooks%2F7%3Ftab%3D1"));
    expect(to.pathname + to.search).toBe("/books/7?tab=1");
  });

  it.each(["https://evil.example/x", "//evil.example", "/\\evil.example"])("ignores an off-site next (%s)", async (next) => {
    verifyOtp.mockResolvedValue({ error: null });
    const to = where(await call(`token_hash=abc&type=email&next=${encodeURIComponent(next)}`));
    expect(to.origin).toBe("https://app.example.test");
    expect(to.pathname).toBe("/home");
  });

  it("sends a failed or missing token to /login with a fixed flag, never the provider text", async () => {
    verifyOtp.mockResolvedValue({ error: { message: "SECRET internal detail" } });
    const failed = where(await call("token_hash=abc&type=recovery"));
    expect(failed.pathname).toBe("/login");
    expect(failed.search).toBe("?link=invalid");
    expect(where(await call("type=recovery")).search).toBe("?link=invalid");
  });

  it.each(["magiclink", "invite", "email_change", "bogus", ""])("refuses link type %j without calling the server", async (type) => {
    const res = await call(`token_hash=abc&type=${type}`);
    expect(where(res).pathname).toBe("/login");
    expect(verifyOtp).not.toHaveBeenCalled();
  });
});
