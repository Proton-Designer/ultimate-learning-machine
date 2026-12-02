import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FakeDb } from "@/lib/reader/server/__tests__/fake-db";
import { SEND_TIMEOUT_MS, sendPushToUser, type PushSender } from "../send-push";

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const VAPID = { publicKey: "B".repeat(87), privateKey: "p".repeat(43), subject: "mailto:me@example.com" };
const MSG = { title: "Cards are due", body: "5 cards ready to review.", url: "/review" };
const KEY = "B".repeat(87);
const AUTH = "a".repeat(22);
const sub = (user: string, host: string) => ({ user_id: user, endpoint: `https://${host}/send/1`, p256dh: KEY, auth_key: AUTH });

function setup(rows: ReturnType<typeof sub>[]) {
  const db = new FakeDb();
  db.seed("push_subscriptions", rows);
  return { db, client: db as unknown as SupabaseClient };
}
const statusError = (statusCode: number) => Object.assign(new Error("push service"), { statusCode });

describe("sendPushToUser", () => {
  it("keys not set up: nothing is read and nothing is sent", async () => {
    const { db, client } = setup([sub(ME, "a.push.example.net")]);
    const sender = vi.fn<PushSender>();
    const r = await sendPushToUser(client, ME, MSG, { sender, vapid: null });
    expect(r).toEqual({ configured: false, total: 0, delivered: 0, removed: 0 });
    expect(sender).not.toHaveBeenCalled();
    expect(db.filtersSeen).toEqual([]);
  });
  it("sends to every device of THIS person only, with a payload of exactly title, body and url", async () => {
    const { client } = setup([sub(ME, "a.push.example.net"), sub(ME, "b.push.example.net"), sub(OTHER, "c.push.example.net")]);
    const sender = vi.fn<PushSender>().mockResolvedValue(undefined);
    const r = await sendPushToUser(client, ME, MSG, { sender, vapid: VAPID });
    expect(r).toEqual({ configured: true, total: 2, delivered: 2, removed: 0 });
    expect(sender.mock.calls.map((c) => c[0].endpoint).sort()).toEqual(["https://a.push.example.net/send/1", "https://b.push.example.net/send/1"]);
    expect(JSON.parse(sender.mock.calls[0][1])).toEqual(MSG);
    expect(sender.mock.calls[0][0].keys).toEqual({ p256dh: KEY, auth: AUTH });
    expect(sender.mock.calls[0][2]).toEqual(VAPID);
  });
  it("a device the push service says is gone (410 or 404) is removed, and only that person's row", async () => {
    const { db, client } = setup([sub(ME, "gone.push.example.net"), sub(ME, "also-gone.push.example.net"), sub(ME, "ok.push.example.net"), { ...sub(OTHER, "gone.push.example.net") }]);
    const sender: PushSender = async (t) => {
      if (t.endpoint.includes("also-gone")) throw statusError(404);
      if (t.endpoint.includes("//gone")) throw statusError(410);
    };
    const r = await sendPushToUser(client, ME, MSG, { sender, vapid: VAPID });
    expect(r).toMatchObject({ total: 3, delivered: 1, removed: 2 });
    const left = db.tables.push_subscriptions.map((s) => `${s.user_id === ME ? "me" : "other"}:${String(s.endpoint).split("/")[2]}`).sort();
    expect(left).toEqual(["me:ok.push.example.net", "other:gone.push.example.net"]);
    expect(db.filtersSeen.filter((f) => f.table === "push_subscriptions" && f.col === "user_id" && f.op === "eq").length).toBeGreaterThanOrEqual(3); // the read and each delete
  });
  it("a person's devices are sent to at the same time, so one slow push service holds them up by one timeout, not by one each", async () => {
    const { client } = setup([sub(ME, "a.push.example.net"), sub(ME, "b.push.example.net"), sub(ME, "c.push.example.net")]);
    let running = 0;
    let most = 0;
    const sender: PushSender = async () => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 20));
      running--;
    };
    expect(await sendPushToUser(client, ME, MSG, { sender, vapid: VAPID })).toMatchObject({ delivered: 3 });
    expect(most).toBe(3);
  });
  it("a send that never answers is given up on after the timeout: the device is kept, the others are still delivered", async () => {
    const { db, client } = setup([sub(ME, "hangs.push.example.net"), sub(ME, "ok.push.example.net")]);
    const sender: PushSender = (t) => (t.endpoint.includes("hangs") ? new Promise<void>(() => {}) : Promise.resolve());
    const started = Date.now();
    const r = await sendPushToUser(client, ME, MSG, { sender, vapid: VAPID, sendTimeoutMs: 30 });
    expect(r).toEqual({ configured: true, total: 2, delivered: 1, removed: 0 });
    expect(db.tables.push_subscriptions).toHaveLength(2);
    expect(Date.now() - started).toBeLessThan(2000);
  });
  it("the default timeout is 10 seconds (the same as the real sender's own)", () => {
    expect(SEND_TIMEOUT_MS).toBe(10_000);
  });
  it("any other failure keeps the device for next time and does not stop the others", async () => {
    const { db, client } = setup([sub(ME, "slow.push.example.net"), sub(ME, "ok.push.example.net"), sub(ME, "limited.push.example.net")]);
    const sender: PushSender = async (t) => {
      if (t.endpoint.includes("slow")) throw new Error("timeout");
      if (t.endpoint.includes("limited")) throw statusError(429);
    };
    const r = await sendPushToUser(client, ME, MSG, { sender, vapid: VAPID });
    expect(r).toEqual({ configured: true, total: 3, delivered: 1, removed: 0 });
    expect(db.tables.push_subscriptions).toHaveLength(3);
  });
  it("a stored address that is not a real https push address is never sent to, and is dropped", async () => {
    const { db, client } = setup([
      { ...sub(ME, "x"), endpoint: "https://127.0.0.1/send/1" },
      { ...sub(ME, "x"), endpoint: "http://fcm.googleapis.com/send/1" },
      { ...sub(ME, "x"), endpoint: "https://169.254.169.254/latest" },
      sub(ME, "ok.push.example.net"),
    ]);
    const sender = vi.fn<PushSender>().mockResolvedValue(undefined);
    const r = await sendPushToUser(client, ME, MSG, { sender, vapid: VAPID });
    expect(sender).toHaveBeenCalledTimes(1);
    expect(sender.mock.calls[0][0].endpoint).toBe("https://ok.push.example.net/send/1");
    expect(r).toEqual({ configured: true, total: 4, delivered: 1, removed: 3 });
    expect(db.tables.push_subscriptions).toHaveLength(1);
  });
  it("no devices: nothing sent, nothing removed", async () => {
    const { client } = setup([sub(OTHER, "c.push.example.net")]);
    const sender = vi.fn<PushSender>();
    expect(await sendPushToUser(client, ME, MSG, { sender, vapid: VAPID })).toEqual({ configured: true, total: 0, delivered: 0, removed: 0 });
    expect(sender).not.toHaveBeenCalled();
  });
  it("the link must be a path inside the app", async () => {
    const { client } = setup([sub(ME, "a.push.example.net")]);
    const sender = vi.fn<PushSender>();
    for (const url of ["https://evil.example.com", "//evil.example.com", "javascript:alert(1)", "", "/\\evil.example.com", "/\\/evil.example.com", "/\t/evil.example.com", "/\n/evil.example.com"]) {
      await expect(sendPushToUser(client, ME, { ...MSG, url }, { sender, vapid: VAPID })).rejects.toThrow("inside the app");
    }
    expect(sender).not.toHaveBeenCalled();
  });
  it("a database error reading the devices is thrown", async () => {
    const boom = { select: () => boom, eq: () => boom, then: (res: (v: unknown) => void) => res({ data: null, error: new Error("db down") }) };
    const failing = { from: () => boom } as unknown as SupabaseClient;
    await expect(sendPushToUser(failing, ME, MSG, { sender: vi.fn(), vapid: VAPID })).rejects.toThrow("db down");
  });
});
