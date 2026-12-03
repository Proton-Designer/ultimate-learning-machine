import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const authed = vi.fn();
const rpc = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ getAuthedUser: () => authed(), getProfile: async () => ({ timezone: "UTC" }) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: (...a: unknown[]) => rpc(...a) }) }));

import { POST } from "../route";

const req = (body: string, headers: Record<string, string> = {}) => new NextRequest("https://app.example.com/api/usage/open", { method: "POST", body, headers });

beforeEach(() => {
  authed.mockReset().mockResolvedValue({ id: "u1" });
  rpc.mockReset().mockResolvedValue({ error: null });
});

describe("POST /api/usage/open", () => {
  it("counts a listed feature for the signed-in person", async () => {
    expect((await POST(req('{"feature":"feed"}'))).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("count_feature_open", expect.objectContaining({ p_feature: "feed" }));
  });
  it("signed out, from another site or not on the list: nothing is written", async () => {
    authed.mockResolvedValue(null);
    expect((await POST(req('{"feature":"feed"}'))).status).toBe(401);
    authed.mockResolvedValue({ id: "u1" });
    expect((await POST(req('{"feature":"feed"}', { "sec-fetch-site": "cross-site" }))).status).toBe(403);
    expect((await POST(req('{"feature":"elsewhere"}'))).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
});
