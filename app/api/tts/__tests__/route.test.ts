import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const authed = vi.fn();
const synth = vi.fn();
const storedKey = vi.fn();
vi.mock("@/lib/supabase/auth", () => ({ getAuthedUser: () => authed() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ marker: "db" }) }));
vi.mock("@/lib/ai/tts", () => ({ synthesizeSpeech: (...a: unknown[]) => synth(...a) }));
vi.mock("@/lib/ai/resolve-key", () => ({ resolveStoredUserKey: (...a: unknown[]) => storedKey(...a) }));

import { GET, POST } from "../route";

const req = (body: string, headers: Record<string, string> = {}) => new NextRequest("https://app.example.com/api/tts", { method: "POST", body, headers });
const audio = () => new ReadableStream<Uint8Array>({ start: (c) => (c.enqueue(new Uint8Array([9])), c.close()) });

beforeEach(() => {
  authed.mockReset().mockResolvedValue({ id: "u1" });
  synth.mockReset().mockResolvedValue({ status: "ok", audio: audio(), costUsd: 0.001 });
  storedKey.mockReset().mockResolvedValue("sk");
});

describe("POST /api/tts", () => {
  it("streams audio/mpeg for the signed-in person, with the default voice when none is named", async () => {
    const res = await POST(req(JSON.stringify({ text: " Hello. " })));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("audio/mpeg");
    expect(synth).toHaveBeenCalledWith({ marker: "db" }, "u1", "Hello.", "nova");
  });

  it("401 JSON when signed out, without any synthesis", async () => {
    authed.mockResolvedValue(null);
    const res = await POST(req(JSON.stringify({ text: "Hi" })));
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({ ok: false, code: "not_signed_in" });
    expect(synth).not.toHaveBeenCalled();
  });

  it("no key, cap and failure come back as JSON with plain words and a code", async () => {
    synth.mockResolvedValueOnce({ status: "no_key" });
    const noKey = await POST(req(JSON.stringify({ text: "Hi" })));
    expect(await noKey.json()).toMatchObject({ ok: false, code: "no_key", message: expect.stringMatching(/OpenAI key/) });
    synth.mockResolvedValueOnce({ status: "cap", message: "You've reached this month's AI budget." });
    const cap = await POST(req(JSON.stringify({ text: "Hi" })));
    expect(cap.status).toBe(402);
    expect(await cap.json()).toMatchObject({ code: "cap", message: "You've reached this month's AI budget." });
    synth.mockResolvedValueOnce({ status: "failed", message: "OpenAI couldn't make the voice this time." });
    expect(await (await POST(req(JSON.stringify({ text: "Hi" })))).json()).toMatchObject({ code: "failed" });
  });

  it("refuses bad input: garbage, no text, an unknown voice, a cross-site origin, too long", async () => {
    expect((await POST(req("{nope"))).status).toBe(400);
    expect((await POST(req(JSON.stringify({ text: "  " })))).status).toBe(400);
    expect((await POST(req(JSON.stringify({ text: "Hi", voice: "robot" })))).status).toBe(400);
    expect((await POST(req(JSON.stringify({ text: "Hi" }), { origin: "https://evil.example" }))).status).toBe(403);
    expect((await POST(req(JSON.stringify({ text: "x".repeat(9000) })))).status).toBe(413);
    expect(synth).not.toHaveBeenCalled();
  });

  it("never throws: an unexpected error is a JSON 500", async () => {
    synth.mockRejectedValue(new Error("boom"));
    const res = await POST(req(JSON.stringify({ text: "Hi" })));
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ ok: false, code: "failed" });
  });
});

describe("GET /api/tts", () => {
  it("says whether the person has an OpenAI key; signed out is 401", async () => {
    expect(await (await GET()).json()).toEqual({ ok: true, natural: true });
    storedKey.mockResolvedValue(null);
    expect(await (await GET()).json()).toEqual({ ok: true, natural: false });
    authed.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
  });
});
