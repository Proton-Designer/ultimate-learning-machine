import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const { authed, seen, record } = vi.hoisted(() => {
  const seen: { action: string; token: string | null; args: unknown[] }[] = [];
  // every listed action records which token it ran under (the scope createClient reads) and with what arguments
  const record = (action: string) => async (...args: unknown[]) => {
    const { phoneToken } = await import("@/lib/supabase/phone-token");
    seen.push({ action, token: phoneToken(), args });
    if (action === "removeOwnExample" && args[0] === "boom") throw new Error("secret detail from the database");
    return { ok: true, action };
  };
  return { authed: vi.fn(), seen, record };
});
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/auth", () => ({ getAuthedUser: () => authed() }));
vi.mock("@/app/(app)/settings/api-key-actions", () => ({
  getApiKeyStatuses: record("getApiKeyStatuses"),
  saveApiKey: record("saveApiKey"),
  removeApiKey: record("removeApiKey"),
  testStoredKey: record("testStoredKey"),
}));
vi.mock("@/app/(app)/library/[bookId]/example-actions", () => ({ makeOwnExample: record("makeOwnExample"), removeOwnExample: record("removeOwnExample") }));
vi.mock("@/app/(app)/library/[bookId]/recall/actions", () => ({ finishRecall: record("finishRecall"), suggestRecallMarks: record("suggestRecallMarks") }));
vi.mock("@/app/(app)/personal/answer-feedback-actions", () => ({ getAnswerFeedback: record("getAnswerFeedback"), getCardFeedbackState: record("getCardFeedbackState"), markCardFeedbackSeen: record("markCardFeedbackSeen") }));
vi.mock("@/app/(app)/personal/self-mastery-actions", () => ({ prepareBookUpload: record("prepareBookUpload"), finalizeBookUpload: record("finalizeBookUpload"), cancelBookUpload: record("cancelBookUpload"), retryBookIngestion: record("retryBookIngestion") }));
vi.mock("@/app/(app)/library/source-actions", () => ({ readLink: record("readLink") }));
vi.mock("@/app/(app)/personal/promotion-actions", () => ({ recordVerdict: record("recordVerdict"), promoteLesson: record("promoteLesson") }));

import { POST } from "../route";
import { ServiceUnavailableError } from "@/lib/supabase/availability";
import { CONNECTOR_CLAIM, phoneToken } from "@/lib/supabase/phone-token";

const TOKEN = "aaa.bbb.ccc";
// like the phone's fetch: a string body always goes with its length
const req = (body: unknown, headers: Record<string, string> = { authorization: `Bearer ${TOKEN}` }) => {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return new NextRequest("https://app.example.com/api/phone", { method: "POST", body: text, headers: { "content-length": String(Buffer.byteLength(text)), ...headers } });
};

beforeEach(() => {
  seen.length = 0;
  authed.mockReset().mockResolvedValue({ id: "u1", email: null });
});

describe("POST /api/phone", () => {
  it("runs a listed action as the phone's person: the token is in scope while it runs", async () => {
    const res = await POST(req({ action: "makeOwnExample", args: ["lesson-1"] }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, result: { ok: true, action: "makeOwnExample" } });
    expect(seen).toEqual([{ action: "makeOwnExample", token: TOKEN, args: ["lesson-1"] }]);
  });

  it("401 without a bearer token, or with one that isn't token-shaped; nothing runs and nobody is looked up", async () => {
    for (const headers of [{}, { authorization: "Basic abc" }, { authorization: "Bearer not-a-token" }, { authorization: `Bearer ${TOKEN} extra` }, { cookie: "sb-x-auth-token=whatever" }]) {
      const res = await POST(req({ action: "getApiKeyStatuses" }, headers as Record<string, string>));
      expect(res.status, JSON.stringify(headers)).toBe(401);
    }
    expect(authed).not.toHaveBeenCalled();
    expect(seen).toEqual([]);
  });

  it("401 when the token is not a signed-in person (bad or expired), 503 when sign-in can't be reached", async () => {
    authed.mockResolvedValue(null);
    expect((await POST(req({ action: "getApiKeyStatuses" }))).status).toBe(401);
    authed.mockRejectedValue(new ServiceUnavailableError());
    expect((await POST(req({ action: "getApiKeyStatuses" }))).status).toBe(503);
    // a token that can't even be read (getClaims throws a plain error) is "not signed in", not an outage
    authed.mockRejectedValue(new Error("Invalid UTF-8 sequence"));
    expect((await POST(req({ action: "getApiKeyStatuses" }))).status).toBe(401);
    expect(seen).toEqual([]);
  });

  it("404 for anything not on the list, including the names every object has", async () => {
    for (const action of ["deleteAccount", "constructor", "__proto__", "toString", "hasOwnProperty", "", 42, null]) {
      expect((await POST(req({ action, args: [] }))).status, String(action)).toBe(404);
    }
    expect(seen).toEqual([]);
  });

  it("400 for a body that isn't JSON, 413 for an oversized one", async () => {
    expect((await POST(req("{nope"))).status).toBe(400);
    expect((await POST(req("x".repeat(70 * 1024)))).status).toBe(413);
    expect(seen).toEqual([]);
  });

  it("the key goes to the web action inside a FormData (never as a plain argument)", async () => {
    await POST(req({ action: "saveApiKey", args: [{ provider: "openai", key: "sk-test-123", modelTier: "cheap" }] }));
    const form = seen[0].args[0] as FormData;
    expect(form).toBeInstanceOf(FormData);
    expect([form.get("provider"), form.get("key"), form.get("label"), form.get("modelTier")]).toEqual(["openai", "sk-test-123", "", "cheap"]);
  });

  it("answer feedback and check-ins: each gets its arguments in the web's shape, junk becomes empty", async () => {
    await POST(req({ action: "getAnswerFeedback", args: ["card-1", "my answer"] }));
    await POST(req({ action: "getCardFeedbackState", args: [{ not: "a string" }] }));
    await POST(req({ action: "markCardFeedbackSeen", args: [["n1", 2, "n2", null]] }));
    await POST(req({ action: "markCardFeedbackSeen", args: ["not a list"] }));
    await POST(req({ action: "recordVerdict", args: [{ promotionId: "p1", verdict: "kept", reason: "", answered: 1 }] }));
    await POST(req({ action: "promoteLesson", args: [{ lessonId: "l1", acceptedText: "try it" }] }));
    expect(seen.map((x) => [x.action, x.args])).toEqual([
      ["getAnswerFeedback", ["card-1", "my answer"]],
      ["getCardFeedbackState", [""]],
      ["markCardFeedbackSeen", [["n1", "n2"]]],
      ["markCardFeedbackSeen", [[]]],
      ["recordVerdict", [{ promotionId: "p1", verdict: "kept", reason: "", answered: 1 }]],
      ["promoteLesson", [{ lessonId: "l1", acceptedText: "try it" }]],
    ]);
  });

  it("adding a book: the web's three steps get their arguments in the web's shape; junk becomes safe defaults", async () => {
    await POST(req({ action: "prepareBookUpload", args: ["Title", "Author", "batch", 1234, "b.pdf", "11111111-1111-4111-8111-111111111111", { from: "paste" }] }));
    await POST(req({ action: "prepareBookUpload", args: [{}, null, "turbo", "big", 7] }));
    await POST(req({ action: "finalizeBookUpload", args: ["book-1", "u1/book-1/source.pdf"] }));
    await POST(req({ action: "cancelBookUpload", args: ["book-1"] }));
    await POST(req({ action: "retryBookIngestion", args: ["book-1"] }));
    await POST(req({ action: "readLink", args: ["https://example.com/a"] }));
    expect(seen.map((x) => [x.action, x.args])).toEqual([
      ["prepareBookUpload", ["Title", "Author", "batch", 1234, "b.pdf", "11111111-1111-4111-8111-111111111111", { from: "paste" }]],
      ["prepareBookUpload", ["", "", "standard", 0, "", undefined, undefined]],
      ["finalizeBookUpload", ["book-1", "u1/book-1/source.pdf"]],
      ["cancelBookUpload", ["book-1"]],
      ["retryBookIngestion", ["book-1"]],
      ["readLink", ["https://example.com/a"]],
    ]);
  });

  it("an action that throws answers a plain 500 and never echoes the error", async () => {
    const res = await POST(req({ action: "removeOwnExample", args: ["boom"] }));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("secret detail");
  });

  it("refuses the AI connector's own session token even when it is a valid sign-in", async () => {
    const part = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
    const connector = `${part({ alg: "HS256" })}.${part({ sub: "u1", ulm_connector: true })}.sig`;
    expect((await POST(req({ action: "getApiKeyStatuses" }, { authorization: `Bearer ${connector}` }))).status).toBe(401);
    const person = `${part({ alg: "HS256" })}.${part({ sub: "u1" })}.sig`;
    expect((await POST(req({ action: "getApiKeyStatuses" }, { authorization: `Bearer ${person}` }))).status).toBe(200);
    expect(seen.map((x) => x.action)).toEqual(["getApiKeyStatuses"]);
  });

  it("the connector claim's name is the one lib/mcp/session.ts writes", async () => {
    const { CONNECTOR_SESSION_CLAIM } = await vi.importActual<{ CONNECTOR_SESSION_CLAIM: string }>("@/lib/mcp/session");
    expect(CONNECTOR_CLAIM).toBe(CONNECTOR_SESSION_CLAIM);
  });

  it("411 when the request doesn't say its length", async () => {
    const r = new NextRequest("https://app.example.com/api/phone", {
      method: "POST",
      headers: { authorization: `Bearer ${TOKEN}` },
      body: new ReadableStream({ start: (c) => { c.enqueue(new TextEncoder().encode(JSON.stringify({ action: "getApiKeyStatuses" }))); c.close(); } }),
      duplex: "half",
    } as unknown as ConstructorParameters<typeof NextRequest>[1]);
    expect((await POST(r)).status).toBe(411);
    expect(seen).toEqual([]);
  });

  it("the token's scope ends with the request", async () => {
    await POST(req({ action: "getApiKeyStatuses" }));
    expect(phoneToken()).toBeNull();
  });
});
