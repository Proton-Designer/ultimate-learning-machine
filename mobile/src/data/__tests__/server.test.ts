// What the phone sends to the web server, and what it says when there is no answer.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { phoneAction, PhoneError } from "@/lib/api";

import { connectKey, EXAMPLE_NO_ANSWER, makeExample, removeExample, removeKey, SUGGEST_NO_ANSWER, suggestMarks, testKey } from "../server";

let token: string | null = "aaa.bbb.ccc";
vi.mock("@/lib/supabase", () => ({ supabase: { auth: { getSession: async () => ({ data: { session: token ? { access_token: token } : null } }) } } }));
vi.mock("@/lib/config", () => ({ WEB_URL: "https://ulm.test" }));
const store = vi.fn();
vi.mock("@react-native-async-storage/async-storage", () => ({ default: { getItem: store, setItem: store, removeItem: store } }));

const sent = vi.fn();
const answer = (status: number, body: unknown) => sent.mockResolvedValue({ status, ok: status >= 200 && status < 300, json: async () => body });
const requests = () => sent.mock.calls.map(([url, init]) => ({ url: url as string, ...(init as { method: string; headers: Record<string, string>; body: string }) }));
const printed: unknown[] = [];

beforeEach(() => {
  token = "aaa.bbb.ccc";
  sent.mockReset();
  store.mockReset();
  printed.length = 0;
  for (const m of ["log", "info", "warn", "error", "debug"] as const) vi.spyOn(console, m).mockImplementation((...a) => void printed.push(a));
  vi.stubGlobal("fetch", sent);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("the phone route call", () => {
  it("posts the action and its arguments to the one route, with the person's token and nowhere else", async () => {
    answer(200, { ok: true, result: { x: 1 } });
    expect(await phoneAction("getApiKeyStatuses", [])).toEqual({ x: 1 });
    expect(requests()).toHaveLength(1);
    expect(requests()[0]).toMatchObject({ url: "https://ulm.test/api/phone", method: "POST", headers: { Authorization: "Bearer aaa.bbb.ccc", "Content-Type": "application/json" } });
    expect(JSON.parse(requests()[0]!.body)).toEqual({ action: "getApiKeyStatuses", args: [] });
  });
  it("signed out: nothing is sent", async () => {
    token = null;
    await expect(phoneAction("getApiKeyStatuses", [])).rejects.toMatchObject({ status: 401 });
    expect(sent).not.toHaveBeenCalled();
  });
  it("an answer that isn't a plain yes is never taken as a result", async () => {
    answer(200, { result: { ok: true } });
    await expect(phoneAction("a")).rejects.toBeInstanceOf(PhoneError);
    answer(500, { ok: true, result: 1 });
    await expect(phoneAction("a")).rejects.toMatchObject({ status: 500 });
    answer(404, { ok: false, error: "Unknown action." });
    await expect(phoneAction("a")).rejects.toMatchObject({ status: 404, message: "Unknown action." });
    sent.mockRejectedValue(new TypeError("Network request failed"));
    await expect(phoneAction("a")).rejects.toMatchObject({ status: 0 });
  });
});

describe("AI keys", () => {
  const KEY = "sk-made-up-key-for-a-test-0000";
  it("connect sends the key in the body only, and keeps and prints nothing", async () => {
    answer(200, { ok: true, result: { ok: true, message: "Key saved and verified." } });
    expect(await connectKey("openai", KEY)).toEqual({ ok: true, message: "Key saved and verified." });
    const [r] = requests();
    expect(r!.url).not.toContain(KEY);
    expect(JSON.stringify(r!.headers)).not.toContain(KEY);
    expect(JSON.parse(r!.body)).toEqual({ action: "saveApiKey", args: [{ provider: "openai", key: KEY }] });
    expect(store).not.toHaveBeenCalled();
    expect(JSON.stringify(printed)).not.toContain(KEY);
  });
  it("test and remove name the provider", async () => {
    answer(200, { ok: true, result: { ok: false, message: "No key stored for this provider." } });
    expect(await testKey("openai")).toEqual({ ok: false, message: "No key stored for this provider." });
    await removeKey("openai");
    expect(requests().map((r) => JSON.parse(r.body))).toEqual([
      { action: "testStoredKey", args: ["openai", "cheap"] },
      { action: "removeApiKey", args: ["openai"] },
    ]);
  });
  it("says why there is no answer, and never says it worked", async () => {
    sent.mockRejectedValue(new TypeError("Network request failed"));
    expect(await connectKey("openai", KEY)).toMatchObject({ ok: false, message: expect.stringContaining("can't be reached") });
    answer(503, { ok: false });
    expect(await connectKey("openai", KEY)).toMatchObject({ ok: false, message: expect.stringContaining("can't be reached") });
    answer(500, { ok: false, error: "x" });
    expect(await connectKey("openai", KEY)).toEqual({ ok: false, message: "That didn't go through. Try again." });
    token = null;
    expect(await connectKey("openai", KEY)).toMatchObject({ ok: false, message: expect.stringContaining("signed out") });
  });
});

describe("an example from my world", () => {
  it("made, blocked and unanswered", async () => {
    answer(200, { ok: true, result: { status: "made", example: "At your shop…" } });
    expect(await makeExample("l1")).toEqual({ ok: true, example: "At your shop…" });
    expect(JSON.parse(requests()[0]!.body)).toEqual({ action: "makeOwnExample", args: ["l1"] });
    answer(200, { ok: true, result: { status: "blocked", blocker: "no_key" } });
    expect(await makeExample("l1")).toEqual({ ok: false, message: "Making an example needs your own AI key. You can add one in Settings. Nothing was sent." });
    sent.mockRejectedValue(new TypeError("Network request failed"));
    expect(await makeExample("l1")).toEqual({ ok: false, message: EXAMPLE_NO_ANSWER });
  });
  it("remove says so when it didn't happen", async () => {
    answer(200, { ok: true, result: { ok: false } });
    expect(await removeExample("l1")).toEqual({ ok: false, message: "Couldn't remove it. Try again." });
    answer(200, { ok: true, result: { ok: true } });
    expect(await removeExample("l1")).toEqual({ ok: true });
  });
});

describe("the AI's suggestion for a recall", () => {
  it("passes the suggestions on, or says why there are none", async () => {
    answer(200, { ok: true, result: { status: "suggested", suggestions: { l1: "partly" }, asked: 6 } });
    expect(await suggestMarks("b1", "r1")).toEqual({ ok: true, suggestions: { l1: "partly" }, asked: 6 });
    expect(JSON.parse(requests()[0]!.body)).toEqual({ action: "suggestRecallMarks", args: ["b1", "r1"] });
    answer(200, { ok: true, result: { status: "limit", message: "You've reached your AI budget this month." } });
    expect(await suggestMarks("b1", "r1")).toEqual({ ok: false, message: "You've reached your AI budget this month." });
    answer(500, {});
    expect(await suggestMarks("b1", "r1")).toEqual({ ok: false, message: SUGGEST_NO_ANSWER });
  });
});
