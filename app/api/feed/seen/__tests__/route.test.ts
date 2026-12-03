import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const authed = vi.fn();
const rpc = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ getAuthedUser: () => authed() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc: (...a: unknown[]) => rpc(...a) }) }));

import { POST } from "../route";

const ID = "33333333-3333-4333-8333-333333333333";
const req = (body: string, headers: Record<string, string> = {}) => new NextRequest("https://app.example.com/api/feed/seen", { method: "POST", body, headers });
const good = JSON.stringify({ lessons: [ID] });

beforeEach(() => {
  authed.mockReset().mockResolvedValue({ id: "u1" });
  rpc.mockReset().mockResolvedValue({ error: null });
});

describe("POST /api/feed/seen", () => {
  it("marks the ideas for the signed-in person", async () => {
    expect((await POST(req(good, { origin: "https://app.example.com" }))).status).toBe(200);
    expect(rpc).toHaveBeenCalledWith("note_feed_seen", { p_lessons: [ID] });
  });
  it("signed out, from another site, too large or not ids: nothing is written", async () => {
    authed.mockResolvedValue(null);
    expect((await POST(req(good))).status).toBe(401);
    authed.mockResolvedValue({ id: "u1" });
    expect((await POST(req(good, { origin: "https://evil.example" }))).status).toBe(403);
    expect((await POST(req(JSON.stringify({ lessons: Array(200).fill(ID) })))).status).toBe(413);
    for (const bad of ['{"lessons":[]}', '{"lessons":["x"]}', "nonsense"]) expect((await POST(req(bad))).status).toBe(400);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("a failed save answers 500", async () => {
    rpc.mockResolvedValue({ error: { code: "57014" } });
    expect((await POST(req(good))).status).toBe(500);
  });
});
