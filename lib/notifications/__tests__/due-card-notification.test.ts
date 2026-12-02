import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FakeDb } from "@/lib/reader/server/__tests__/fake-db";

const { countDueCards } = vi.hoisted(() => ({ countDueCards: vi.fn() }));
vi.mock("@/lib/self-mastery/session/build-session", () => ({ countDueCards }));

import { DUE_WINDOW_MINUTES, dispatchDueCardNotifications, isInReminderWindow, notifyDueCards } from "../due-card-notification";
import type { PushSender } from "../send-push";
import { enforceUnique } from "./unique-fake";

const ME = "11111111-1111-4111-8111-111111111111";
const OTHER = "22222222-2222-4222-8222-222222222222";
const VAPID = { publicKey: "B".repeat(87), privateKey: "p".repeat(43), subject: "mailto:me@example.com" };
const dev = (user: string, host = "a.push.example.net") => ({ user_id: user, endpoint: `https://${host}/send/1`, p256dh: "B".repeat(87), auth_key: "a".repeat(22) });
const TZ = "America/Chicago";
const NOW = new Date("2026-12-02T01:30:00Z"); // Tue 1 Dec 19:30 in Chicago (still 1 Dec there, already 2 Dec in UTC)

function setup(devices = [dev(ME)], log: Record<string, unknown>[] = []) {
  const db = new FakeDb();
  db.seed("push_subscriptions", devices);
  db.seed("due_card_notification_log", log);
  return { db, client: db as unknown as SupabaseClient };
}
beforeEach(() => {
  // braces on purpose: a function returned from beforeEach is run by vitest as a clean-up after the test
  countDueCards.mockReset().mockResolvedValue(5);
});

describe("notifyDueCards", () => {
  it("sends a number and a link to the review page, with no book text", async () => {
    const { client } = setup();
    const sender = vi.fn<PushSender>().mockResolvedValue(undefined);
    expect(await notifyDueCards(client, ME, TZ, NOW, { sender, vapid: VAPID })).toBe("sent");
    expect(JSON.parse(sender.mock.calls[0][1])).toEqual({ title: "Cards are due", body: "5 cards are ready to review.", url: "/review" });
    expect(countDueCards).toHaveBeenCalledWith(client, ME, NOW);
  });
  it("says '1 card' for one", async () => {
    countDueCards.mockResolvedValue(1);
    const { client } = setup();
    const sender = vi.fn<PushSender>().mockResolvedValue(undefined);
    await notifyDueCards(client, ME, TZ, NOW, { sender, vapid: VAPID });
    expect(JSON.parse(sender.mock.calls[0][1]).body).toBe("1 card is ready to review.");
  });
  it("quiet when nothing is due: nothing sent, nothing recorded, so a later run the same day can still tell them", async () => {
    countDueCards.mockResolvedValue(0);
    const { db, client } = setup();
    const sender = vi.fn<PushSender>();
    expect(await notifyDueCards(client, ME, TZ, NOW, { sender, vapid: VAPID })).toBe("quiet");
    expect(sender).not.toHaveBeenCalled();
    expect(db.tables.due_card_notification_log).toHaveLength(0);
  });
  it("at most one a day: the second run the same local day sends nothing; the next local day sends again", async () => {
    const { db, client } = setup();
    const sender = vi.fn<PushSender>().mockResolvedValue(undefined);
    enforceUnique(db, "due_card_notification_log", ["user_id", "sent_date"]);
    expect(await notifyDueCards(client, ME, TZ, NOW, { sender, vapid: VAPID })).toBe("sent");
    expect(await notifyDueCards(client, ME, TZ, new Date("2026-12-02T02:30:00Z"), { sender, vapid: VAPID })).toBe("already_sent");
    expect(sender).toHaveBeenCalledTimes(1);
    expect(await notifyDueCards(client, ME, TZ, new Date("2026-12-02T19:30:00Z"), { sender, vapid: VAPID })).toBe("sent"); // 13:30 on 2 Dec in Chicago
    expect(sender).toHaveBeenCalledTimes(2);
  });
  it("the day is the person's own: 19:30 Chicago on 1 Dec is recorded as 1 Dec, not the UTC 2 Dec", async () => {
    const { db, client } = setup();
    await notifyDueCards(client, ME, TZ, NOW, { sender: async () => {}, vapid: VAPID });
    expect(db.tables.due_card_notification_log).toEqual([expect.objectContaining({ user_id: ME, sent_date: "2026-12-01" })]);
  });
  it("nothing delivered (keys not set up, no device, all failed): the day's claim is released", async () => {
    for (const s of [{ devices: [dev(ME)], vapid: null, fail: false }, { devices: [] as ReturnType<typeof dev>[], vapid: VAPID, fail: false }, { devices: [dev(ME)], vapid: VAPID, fail: true }]) {
      const { db, client } = setup(s.devices);
      const sender: PushSender = async () => {
        if (s.fail) throw new Error("down");
      };
      expect(await notifyDueCards(client, ME, TZ, NOW, { sender, vapid: s.vapid })).toBe("not_delivered");
      expect(db.tables.due_card_notification_log).toHaveLength(0);
    }
  });
  it("only the person's own devices are used", async () => {
    const { client } = setup([dev(ME, "mine.push.example.net"), dev(OTHER, "theirs.push.example.net")]);
    const sender = vi.fn<PushSender>().mockResolvedValue(undefined);
    await notifyDueCards(client, ME, TZ, NOW, { sender, vapid: VAPID });
    expect(sender.mock.calls.map((c) => c[0].endpoint)).toEqual(["https://mine.push.example.net/send/1"]);
  });
  it("a failure counting the cards is thrown, nothing sent", async () => {
    countDueCards.mockImplementation(() => {
      throw new Error("db down"); // thrown inside notifyDueCards' own async body: it comes out as that call's rejection
    });
    const { client } = setup();
    const sender = vi.fn<PushSender>();
    await expect(notifyDueCards(client, ME, TZ, NOW, { sender, vapid: VAPID })).rejects.toThrow("db down");
    expect(sender).not.toHaveBeenCalled();
  });
});

describe("isInReminderWindow", () => {
  it("is true from the reminder time until the window ends, in the person's clock, and false before and after", () => {
    const at = (iso: string) => isInReminderWindow(new Date(iso), TZ, "19:00:00");
    expect(at("2026-12-02T00:59:00Z")).toBe(false); // 18:59
    expect(at("2026-12-02T01:00:00Z")).toBe(true); // 19:00
    expect(at("2026-12-02T03:59:00Z")).toBe(true); // 21:59
    expect(at("2026-12-02T04:00:00Z")).toBe(false); // 22:00 = window ended (180 min)
    expect(DUE_WINDOW_MINUTES).toBe(180);
  });
  it("wraps past midnight, and an unreadable time is never in the window", () => {
    expect(isInReminderWindow(new Date("2026-12-02T07:30:00Z"), "UTC", "23:00:00")).toBe(false); // 07:30 vs 23:00..02:00
    expect(isInReminderWindow(new Date("2026-12-02T01:30:00Z"), "UTC", "23:00:00")).toBe(true);
    expect(isInReminderWindow(NOW, TZ, "later")).toBe(false);
  });
});

describe("dispatchDueCardNotifications", () => {
  function dispatchSetup() {
    const db = new FakeDb();
    db.seed("push_subscriptions", [dev(ME), dev(ME, "b.push.example.net"), dev(OTHER, "c.push.example.net"), dev("33333333-3333-4333-8333-333333333333", "d.push.example.net")]);
    db.seed("profiles", [{ user_id: ME, timezone: TZ }, { user_id: OTHER, timezone: TZ }, { user_id: "33333333-3333-4333-8333-333333333333", timezone: TZ }]);
    db.seed("user_settings", [
      { user_id: ME, notification_enabled: true, notification_time: "19:00:00" },
      { user_id: OTHER, notification_enabled: false, notification_time: "19:00:00" }, // turned off
      { user_id: "33333333-3333-4333-8333-333333333333", notification_enabled: true, notification_time: "08:00:00" }, // not their time yet
    ]);
    db.seed("due_card_notification_log", []);
    return { db, client: db as unknown as SupabaseClient };
  }
  it("tells only people whose reminders are on and whose time has come (once each, however many devices)", async () => {
    const { client } = dispatchSetup();
    const sender = vi.fn<PushSender>().mockResolvedValue(undefined);
    const r = await dispatchDueCardNotifications(client, NOW, { sender, vapid: VAPID });
    expect(r).toEqual({ checked: 1, sent: 1, failed: 0 });
    expect(sender).toHaveBeenCalledTimes(2); // both of ME's devices
    expect(countDueCards.mock.calls.map((c) => c[1])).toEqual([ME]);
  });
  it("a person with no settings row gets the default reminder time (19:00)", async () => {
    const { db, client } = dispatchSetup();
    db.tables.user_settings = [];
    const r = await dispatchDueCardNotifications(client, NOW, { sender: async () => {}, vapid: VAPID });
    expect(r.checked).toBe(3);
  });
  it("one person's failure does not stop the others", async () => {
    const { db, client } = dispatchSetup();
    db.tables.user_settings = [];
    countDueCards.mockImplementation((_c: unknown, user: string) => {
      if (user === ME) throw new Error("boom");
      return Promise.resolve(2);
    });
    const sender = vi.fn<PushSender>().mockResolvedValue(undefined);
    const r = await dispatchDueCardNotifications(client, NOW, { sender, vapid: VAPID });
    expect(r).toEqual({ checked: 3, sent: 2, failed: 1 });
  });
  it("keys not set up: nobody is told", async () => {
    const { client } = dispatchSetup();
    const sender = vi.fn<PushSender>();
    const r = await dispatchDueCardNotifications(client, NOW, { sender, vapid: null });
    expect(r.sent).toBe(0);
    expect(sender).not.toHaveBeenCalled();
  });
  it("no devices at all: nothing to do", async () => {
    const db = new FakeDb();
    expect(await dispatchDueCardNotifications(db as unknown as SupabaseClient, NOW, { vapid: VAPID })).toEqual({ checked: 0, sent: 0, failed: 0 });
  });
});
