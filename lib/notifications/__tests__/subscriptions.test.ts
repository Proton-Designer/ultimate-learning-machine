import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FakeDb } from "@/lib/reader/server/__tests__/fake-db";
import { enforceUnique } from "./unique-fake";
import { MAX_SUBSCRIPTIONS_PER_PERSON } from "../push-endpoint";
import { getNotificationStateCore, removeSubscriptionCore, saveSubscriptionCore } from "../subscriptions";

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const KEY = "B".repeat(87);
const AUTH = "a".repeat(22);
const sub = (host = "a.push.example.net", keys = { p256dh: KEY, auth: AUTH }) => ({ endpoint: `https://${host}/send/1`, keys });
const row = (user: string, host: string) => ({ user_id: user, endpoint: `https://${host}/send/1`, p256dh: KEY, auth_key: AUTH });

function setup(rows: Record<string, unknown>[] = []) {
  const db = new FakeDb();
  db.seed("push_subscriptions", rows);
  enforceUnique(db, "push_subscriptions", ["endpoint"]);
  return { db, client: db as unknown as SupabaseClient };
}
const configure = () => {
  vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "B".repeat(87));
  vi.stubEnv("VAPID_PRIVATE_KEY", "p".repeat(43));
  vi.stubEnv("VAPID_SUBJECT", "mailto:me@example.com");
};
beforeEach(() => {
  vi.unstubAllEnvs();
  configure();
});
afterEach(() => vi.unstubAllEnvs());

describe("saveSubscriptionCore", () => {
  it("stores a checked subscription as the caller's own row", async () => {
    const { db, client } = setup();
    expect(await saveSubscriptionCore(client, ME, sub())).toEqual({ ok: true });
    expect(db.tables.push_subscriptions).toEqual([expect.objectContaining({ user_id: ME, endpoint: "https://a.push.example.net/send/1", p256dh: KEY, auth_key: AUTH })]);
  });
  it("the owner can never be chosen by the input: a user_id in it is ignored", async () => {
    const { db, client } = setup();
    await saveSubscriptionCore(client, ME, { ...sub(), user_id: OTHER, userId: OTHER });
    expect(db.tables.push_subscriptions.map((r) => r.user_id)).toEqual([ME]);
  });
  it("refuses an unchecked subscription and stores nothing (private address, bad keys, wrong shape)", async () => {
    const { db, client } = setup();
    for (const bad of [{ ...sub(), endpoint: "https://127.0.0.1/x" }, { ...sub(), endpoint: "http://a.push.example.net/x" }, sub("a.push.example.net", { p256dh: "short", auth: AUTH }), null, "x", { endpoint: 5 }]) {
      expect((await saveSubscriptionCore(client, ME, bad)).ok).toBe(false);
    }
    expect(db.tables.push_subscriptions).toHaveLength(0);
  });
  it("the same device again refreshes its keys, without a second row", async () => {
    const { db, client } = setup([row(ME, "a.push.example.net")]);
    expect(await saveSubscriptionCore(client, ME, sub("a.push.example.net", { p256dh: "C".repeat(87), auth: "d".repeat(22) }))).toEqual({ ok: true });
    expect(db.tables.push_subscriptions).toEqual([expect.objectContaining({ user_id: ME, p256dh: "C".repeat(87), auth_key: "d".repeat(22) })]);
  });
  it("refreshing a device changes only the caller's row, even if another person's row somehow carries the same address", async () => {
    const db = new FakeDb(); // no unique rule here on purpose
    db.seed("push_subscriptions", [row(ME, "a.push.example.net"), row(OTHER, "a.push.example.net")]);
    await saveSubscriptionCore(db as unknown as SupabaseClient, ME, sub("a.push.example.net", { p256dh: "C".repeat(87), auth: "d".repeat(22) }));
    const theirs = db.tables.push_subscriptions.find((r) => r.user_id === OTHER);
    expect(theirs).toMatchObject({ p256dh: KEY, auth_key: AUTH }); // untouched
    expect(db.tables.push_subscriptions.find((r) => r.user_id === ME)).toMatchObject({ p256dh: "C".repeat(87) });
  });
  it("an address that is already another person's row is refused and their row is untouched", async () => {
    const { db, client } = setup([row(OTHER, "a.push.example.net")]);
    const r = await saveSubscriptionCore(client, ME, sub("a.push.example.net", { p256dh: "C".repeat(87), auth: "d".repeat(22) }));
    expect(r).toMatchObject({ ok: false, message: expect.stringContaining("another account") });
    expect(db.tables.push_subscriptions).toEqual([row(OTHER, "a.push.example.net")]);
  });
  it("a person can have a few devices, not an unlimited number", async () => {
    const { db, client } = setup(Array.from({ length: MAX_SUBSCRIPTIONS_PER_PERSON }, (_, i) => row(ME, `d${i}.push.example.net`)));
    expect((await saveSubscriptionCore(client, ME, sub("new.push.example.net"))).ok).toBe(false);
    expect(db.tables.push_subscriptions).toHaveLength(MAX_SUBSCRIPTIONS_PER_PERSON);
    expect((await saveSubscriptionCore(client, ME, sub("d0.push.example.net"))).ok).toBe(true); // an existing device may still refresh
    // other people's devices do not count against this person
    const { client: c2 } = setup([...Array.from({ length: MAX_SUBSCRIPTIONS_PER_PERSON }, (_, i) => row(OTHER, `o${i}.push.example.net`))]);
    expect((await saveSubscriptionCore(c2, ME, sub("mine.push.example.net"))).ok).toBe(true);
  });
  it("when the database's own limit refuses the device (two saves at the same moment), the person gets the same plain answer", async () => {
    const { db, client } = setup(Array.from({ length: MAX_SUBSCRIPTIONS_PER_PERSON - 1 }, (_, i) => row(ME, `d${i}.push.example.net`)));
    const real = db.from.bind(db);
    db.from = ((t: string) => {
      const q = real(t) as unknown as { insert: (r: Record<string, unknown>) => unknown };
      if (t === "push_subscriptions") q.insert = () => Promise.resolve({ error: { code: "53400", message: "at most 10 notification devices per person" } });
      return q;
    }) as typeof db.from;
    const r = await saveSubscriptionCore(client, ME, sub("late.push.example.net"));
    expect(r).toEqual({ ok: false, message: `Notifications are already on for ${MAX_SUBSCRIPTIONS_PER_PERSON} devices. Turn one off first.` });
    expect(JSON.stringify(r)).not.toContain("at most 10 notification devices per person");
  });
  it("the limit in the third database file is the same number as the app's", () => {
    const sql = readFileSync(path.join(process.cwd(), "supabase/migrations/20261202000200_due_card_timer.sql"), "utf8");
    const m = /v_max constant integer := (\d+);/.exec(sql);
    expect(m, "the trigger's limit").not.toBeNull();
    expect(Number(m![1])).toBe(MAX_SUBSCRIPTIONS_PER_PERSON);
    expect(sql).toMatch(/errcode = '53400'/);
  });
  it("keys not set up: refused, nothing stored", async () => {
    vi.stubEnv("VAPID_PRIVATE_KEY", "");
    const { db, client } = setup();
    expect(await saveSubscriptionCore(client, ME, sub())).toMatchObject({ ok: false, message: expect.stringContaining("aren't set up") });
    expect(db.tables.push_subscriptions).toHaveLength(0);
  });
  it("a database failure gives a plain message, never the database's text", async () => {
    const boom = { select: () => boom, eq: () => boom, then: (res: (v: unknown) => void) => res({ data: null, error: new Error("SECRET internal detail") }) };
    const r = await saveSubscriptionCore({ from: () => boom } as unknown as SupabaseClient, ME, sub());
    expect(r).toEqual({ ok: false, message: "Couldn't change notifications. Try again." });
    expect(JSON.stringify(r)).not.toContain("SECRET");
  });
});

describe("removeSubscriptionCore", () => {
  it("removes only the caller's own row for that address", async () => {
    const { db, client } = setup([row(ME, "a.push.example.net"), row(ME, "b.push.example.net"), row(OTHER, "c.push.example.net")]);
    expect(await removeSubscriptionCore(client, ME, "https://a.push.example.net/send/1")).toEqual({ ok: true });
    expect(db.tables.push_subscriptions.map((r) => String(r.endpoint).split("/")[2]).sort()).toEqual(["b.push.example.net", "c.push.example.net"]);
  });
  it("cannot remove another person's device, even by naming its address", async () => {
    const { db, client } = setup([row(OTHER, "c.push.example.net")]);
    await removeSubscriptionCore(client, ME, "https://c.push.example.net/send/1");
    expect(db.tables.push_subscriptions).toHaveLength(1);
    expect(db.filtersSeen.filter((f) => f.col === "user_id" && f.op === "eq").length).toBeGreaterThan(0);
  });
  it("refuses something that is not a push address", async () => {
    const { client } = setup();
    for (const bad of [null, 5, "", "http://x", {}]) expect((await removeSubscriptionCore(client, ME, bad)).ok).toBe(false);
  });
});

describe("getNotificationStateCore", () => {
  it("counts only the caller's devices and reports the public key when set up", async () => {
    const { client } = setup([row(ME, "a.push.example.net"), row(ME, "b.push.example.net"), row(OTHER, "c.push.example.net")]);
    // FakeDb has no head/count: stub a counting client for the one query
    const counting = { from: () => ({ select: () => ({ eq: (_c: string, v: string) => Promise.resolve({ count: v === ME ? 2 : 0, error: null }) }) }) } as unknown as SupabaseClient;
    expect(await getNotificationStateCore(counting, ME)).toEqual({ configured: true, publicKey: "B".repeat(87), deviceCount: 2 });
    void client;
  });
  it("not set up: says so and gives no key", async () => {
    vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "");
    const counting = { from: () => ({ select: () => ({ eq: () => Promise.resolve({ count: 0, error: null }) }) }) } as unknown as SupabaseClient;
    expect(await getNotificationStateCore(counting, ME)).toEqual({ configured: false, publicKey: null, deviceCount: 0 });
  });
  it("a database error is thrown", async () => {
    const failing = { from: () => ({ select: () => ({ eq: () => Promise.resolve({ count: null, error: new Error("db down") }) }) }) } as unknown as SupabaseClient;
    await expect(getNotificationStateCore(failing, ME)).rejects.toThrow("db down");
  });
});
