import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FakeDb } from "@/lib/reader/server/__tests__/fake-db";
import { notifyBookReady } from "../book-ready-notification";
import type { PushSender } from "../send-push";
import { enforceUnique } from "./unique-fake";

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const BOOK = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const VAPID = { publicKey: "B".repeat(87), privateKey: "p".repeat(43), subject: "mailto:me@example.com" };
const dev = (user: string, host = "a.push.example.net") => ({ user_id: user, endpoint: `https://${host}/send/1`, p256dh: "B".repeat(87), auth_key: "a".repeat(22) });

function setup(over: { books?: Record<string, unknown>[]; devices?: Record<string, unknown>[]; log?: Record<string, unknown>[] } = {}) {
  const db = new FakeDb();
  db.seed("books", over.books ?? [{ id: BOOK, user_id: ME, title: "SECRET BOOK TITLE: private notes", deleted_at: null }]);
  db.seed("push_subscriptions", over.devices ?? [dev(ME)]);
  db.seed("book_ready_notification_log", over.log ?? []);
  return { db, client: db as unknown as SupabaseClient };
}

describe("notifyBookReady", () => {
  it("sends one message with no book text (not even the title) that links to the book's library page", async () => {
    const { db, client } = setup();
    const sender = vi.fn<PushSender>().mockResolvedValue(undefined);
    await notifyBookReady(client, ME, BOOK, { sender, vapid: VAPID });
    expect(sender).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(sender.mock.calls[0][1]);
    expect(payload).toEqual({ title: "Your book is ready", body: "Open it to start reading or reviewing.", url: `/library/${BOOK}` });
    expect(sender.mock.calls[0][1]).not.toContain("SECRET");
    expect(db.tables.book_ready_notification_log).toHaveLength(1);
  });
  it("only once per book: a second run sends nothing", async () => {
    const { db, client } = setup();
    enforceUnique(db, "book_ready_notification_log", ["book_id"]);
    const sender = vi.fn<PushSender>().mockResolvedValue(undefined);
    await notifyBookReady(client, ME, BOOK, { sender, vapid: VAPID });
    await notifyBookReady(client, ME, BOOK, { sender, vapid: VAPID });
    expect(sender).toHaveBeenCalledTimes(1);
  });
  it("never for a hidden (deleted) book, and it leaves no claim behind", async () => {
    const { db, client } = setup({ books: [{ id: BOOK, user_id: ME, title: "x", deleted_at: "2026-12-01T00:00:00Z" }] });
    const sender = vi.fn<PushSender>();
    await notifyBookReady(client, ME, BOOK, { sender, vapid: VAPID });
    expect(sender).not.toHaveBeenCalled();
    expect(db.tables.book_ready_notification_log).toHaveLength(0);
  });
  it("never for a book that is not this person's, or does not exist", async () => {
    const { client } = setup({ books: [{ id: BOOK, user_id: OTHER, title: "x", deleted_at: null }] });
    const sender = vi.fn<PushSender>();
    await notifyBookReady(client, ME, BOOK, { sender, vapid: VAPID });
    await notifyBookReady(client, ME, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", { sender, vapid: VAPID });
    expect(sender).not.toHaveBeenCalled();
  });
  it("only the owner's devices are used", async () => {
    const { client } = setup({ devices: [dev(ME, "mine.push.example.net"), dev(OTHER, "theirs.push.example.net")] });
    const sender = vi.fn<PushSender>().mockResolvedValue(undefined);
    await notifyBookReady(client, ME, BOOK, { sender, vapid: VAPID });
    expect(sender.mock.calls.map((c) => c[0].endpoint)).toEqual(["https://mine.push.example.net/send/1"]);
  });
  it("nothing delivered (no device, keys not set up, or every send failed): the claim is released so a later run can still tell them", async () => {
    for (const scenario of [{ devices: [] as Record<string, unknown>[], vapid: VAPID }, { devices: [dev(ME)], vapid: null }, { devices: [dev(ME)], vapid: VAPID, fail: true }]) {
      const { db, client } = setup({ devices: scenario.devices });
      const sender: PushSender = async () => {
        if (scenario.fail) throw new Error("push service down");
      };
      await notifyBookReady(client, ME, BOOK, { sender, vapid: scenario.vapid });
      expect(db.tables.book_ready_notification_log).toHaveLength(0);
    }
  });
  it("a claim that already exists (told before, or another run is telling right now) sends nothing", async () => {
    const { db, client } = setup({ log: [{ user_id: ME, book_id: BOOK }] });
    enforceUnique(db, "book_ready_notification_log", ["book_id"]);
    const sender = vi.fn<PushSender>();
    await notifyBookReady(client, ME, BOOK, { sender, vapid: VAPID });
    expect(sender).not.toHaveBeenCalled();
    expect(db.tables.book_ready_notification_log).toHaveLength(1); // the existing claim is left alone, not released
  });
  it("a database error reading the book is thrown, not swallowed", async () => {
    const boom = { select: () => boom, eq: () => boom, is: () => boom, maybeSingle: () => boom, then: (res: (v: unknown) => void) => res({ data: null, error: new Error("db down") }) };
    await expect(notifyBookReady({ from: () => boom } as unknown as SupabaseClient, ME, BOOK, { vapid: VAPID })).rejects.toThrow("db down");
  });
});
