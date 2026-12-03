import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { FakeDb } from "@/lib/reader/server/__tests__/fake-db";

const { countDueCards } = vi.hoisted(() => ({ countDueCards: vi.fn() }));
vi.mock("@/lib/self-mastery/session/build-session", () => ({ countDueCards }));
const { getDueCheckInsCore } = vi.hoisted(() => ({ getDueCheckInsCore: vi.fn() }));
vi.mock("@/lib/promotions/read-core", () => ({ getDueCheckInsCore }));

import { DEFAULT_CONCURRENCY, DUE_WINDOW_MINUTES, GROUP_SIZE, dispatchDueCardNotifications, isInReminderWindow, notifyDueCards, reminderWindowDate } from "../due-card-notification";
import type { PushSender } from "../send-push";
import { enforceUnique, postgrestLike } from "./unique-fake";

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
  getDueCheckInsCore.mockReset().mockResolvedValue([]);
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
  const checkIns = (n: number) => Array.from({ length: n }, () => ({ lessonTitle: "SECRET TITLE", acceptedText: "SECRET PLAN" }));
  it.each<[number, number, { title: string; body: string }]>([
    [0, 1, { title: "A check-in is due", body: "1 thing you tried is ready for a check-in." }],
    [0, 3, { title: "Check-ins are due", body: "3 things you tried are ready for a check-in." }],
    [2, 1, { title: "Cards are due", body: "2 cards are ready to review. 1 thing you tried is ready for a check-in." }],
  ])("%i cards and %i check-ins: numbers only, a link to the page that shows both, nothing of the plan", async (cards, checks, said) => {
    countDueCards.mockResolvedValue(cards);
    getDueCheckInsCore.mockResolvedValue(checkIns(checks));
    const { db, client } = setup();
    const sender = vi.fn<PushSender>().mockResolvedValue(undefined);
    expect(await notifyDueCards(client, ME, TZ, NOW, { sender, vapid: VAPID })).toBe("sent");
    expect(JSON.parse(sender.mock.calls[0][1])).toEqual({ ...said, url: "/review" });
    expect(sender.mock.calls[0][1]).not.toContain("SECRET");
    expect(getDueCheckInsCore).toHaveBeenCalledWith(client, ME, TZ, NOW);
    expect(db.tables.due_card_notification_log).toHaveLength(1); // the same once-a-day claim as for cards
  });
  it("check-ins that cannot be read do not hold back the card reminder; with no card due either, nothing is claimed, so a later run looks again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    getDueCheckInsCore.mockRejectedValue(new Error("down"));
    const first = setup();
    const sender = vi.fn<PushSender>().mockResolvedValue(undefined);
    expect(await notifyDueCards(first.client, ME, TZ, NOW, { sender, vapid: VAPID })).toBe("sent");
    expect(JSON.parse(sender.mock.calls[0][1]).body).toBe("5 cards are ready to review.");
    countDueCards.mockResolvedValue(0);
    const second = setup();
    expect(await notifyDueCards(second.client, ME, TZ, NOW, { sender, vapid: VAPID })).toBe("quiet");
    expect(second.db.tables.due_card_notification_log).toHaveLength(0);
    vi.restoreAllMocks();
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
    expect(r).toEqual({ checked: 1, sent: 1, failed: 0, deferred: 0 });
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
    expect(r).toEqual({ checked: 3, sent: 2, failed: 1, deferred: 0 });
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
    expect(await dispatchDueCardNotifications(db as unknown as SupabaseClient, NOW, { vapid: VAPID })).toEqual({ checked: 0, sent: 0, failed: 0, deferred: 0 });
  });
});

describe("reminderWindowDate: the day a reminder belongs to is the local date on which its window STARTED", () => {
  const at = (iso: string, tz: string, time: string) => reminderWindowDate(new Date(iso), tz, time);
  it("is null outside the window and the start date inside it (a window that runs past midnight keeps the day it started on)", () => {
    expect(at("2026-12-05T21:59:00Z", "UTC", "22:00:00")).toBeNull();
    expect(at("2026-12-05T22:00:00Z", "UTC", "22:00:00")).toBe("2026-12-05");
    expect(at("2026-12-05T23:59:00Z", "UTC", "22:00:00")).toBe("2026-12-05");
    expect(at("2026-12-06T00:00:00Z", "UTC", "22:00:00")).toBe("2026-12-05"); // past midnight: still the 5th's reminder
    expect(at("2026-12-06T00:30:00Z", "UTC", "22:00:00")).toBe("2026-12-05");
    expect(at("2026-12-06T00:59:00Z", "UTC", "22:00:00")).toBe("2026-12-05");
    expect(at("2026-12-06T01:00:00Z", "UTC", "22:00:00")).toBeNull(); // 22:00 + 180 min = 01:00: over
    expect(at("2026-12-05T23:59:00Z", "UTC", "23:59:00")).toBe("2026-12-05");
    expect(at("2026-12-06T00:30:00Z", "UTC", "23:59:00")).toBe("2026-12-05");
    expect(at("2026-12-06T00:30:00Z", "UTC", "00:30:00")).toBe("2026-12-06"); // starts just after midnight: the new day
    expect(at("2026-12-06T02:29:00Z", "UTC", "00:30:00")).toBe("2026-12-06");
    expect(at("2026-12-06T03:30:00Z", "UTC", "00:30:00")).toBeNull();
  });
  it("uses the person's own clock and calendar, not UTC", () => {
    // 22:00 reminder in Chicago: 04:00Z on the 6th is 22:00 on the 5th there; 06:30Z is 00:30 on the 6th there
    expect(at("2026-12-06T04:00:00Z", "America/Chicago", "22:00:00")).toBe("2026-12-05");
    expect(at("2026-12-06T06:30:00Z", "America/Chicago", "22:00:00")).toBe("2026-12-05");
    expect(at("2026-12-06T07:00:00Z", "America/Chicago", "22:00:00")).toBeNull();
    // Tokyo is a day ahead of Chicago: 15:00Z on the 5th is 00:00 on the 6th there, and the 22:00 window started on the 5th
    expect(at("2026-12-05T15:00:00Z", "Asia/Tokyo", "22:00:00")).toBe("2026-12-05");
  });
  it("an unreadable time is never in the window", () => {
    expect(at("2026-12-05T22:00:00Z", "UTC", "later")).toBeNull();
  });
});

describe("one reminder per window, also when the window runs past midnight, and on a night the clocks change", () => {
  function runs(tz: string, time: string, instants: string[]) {
    const db = new FakeDb();
    db.seed("push_subscriptions", [dev(ME)]);
    db.seed("profiles", [{ user_id: ME, timezone: tz }]);
    db.seed("user_settings", [{ user_id: ME, notification_enabled: true, notification_time: time }]);
    db.seed("due_card_notification_log", []);
    enforceUnique(db, "due_card_notification_log", ["user_id", "sent_date"]);
    const sender = vi.fn<PushSender>().mockResolvedValue(undefined);
    return (async () => {
      const sentAt: string[] = [];
      for (const iso of instants) {
        const before = sender.mock.calls.length;
        await dispatchDueCardNotifications(db as unknown as SupabaseClient, new Date(iso), { sender, vapid: VAPID });
        if (sender.mock.calls.length > before) sentAt.push(iso);
      }
      return { sentAt, dates: db.tables.due_card_notification_log.map((r) => r.sent_date) };
    })();
  }
  it("a 22:00 reminder: sent at 22:00, and NOT again at 23:59, 00:00 or 00:30 (it used to go out again just after midnight)", async () => {
    const r = await runs("UTC", "22:00:00", ["2026-12-05T22:00:00Z", "2026-12-05T23:59:00Z", "2026-12-06T00:00:00Z", "2026-12-06T00:30:00Z", "2026-12-06T00:59:00Z"]);
    expect(r.sentAt).toEqual(["2026-12-05T22:00:00Z"]);
    expect(r.dates).toEqual(["2026-12-05"]);
  });
  it("a 22:00 reminder, first run only after midnight (a late timer): one reminder, for the day the window started", async () => {
    const r = await runs("UTC", "22:00:00", ["2026-12-06T00:15:00Z", "2026-12-06T00:45:00Z"]);
    expect(r.sentAt).toEqual(["2026-12-06T00:15:00Z"]);
    expect(r.dates).toEqual(["2026-12-05"]);
  });
  it("a 23:59 reminder and a 00:30 reminder: one each window, and the next evening's window is a new day", async () => {
    expect((await runs("UTC", "23:59:00", ["2026-12-05T23:59:00Z", "2026-12-06T00:30:00Z", "2026-12-06T02:00:00Z"])).dates).toEqual(["2026-12-05"]);
    const r = await runs("UTC", "00:30:00", ["2026-12-06T00:30:00Z", "2026-12-06T01:00:00Z", "2026-12-07T00:30:00Z"]);
    expect(r.sentAt).toEqual(["2026-12-06T00:30:00Z", "2026-12-07T00:30:00Z"]);
    expect(r.dates).toEqual(["2026-12-06", "2026-12-07"]);
  });
  it("a 22:00 reminder in Chicago the next night is a new day, in that person's own calendar", async () => {
    const r = await runs("America/Chicago", "22:00:00", ["2026-12-06T04:00:00Z", "2026-12-06T06:30:00Z", "2026-12-07T04:00:00Z"]);
    expect(r.sentAt).toEqual(["2026-12-06T04:00:00Z", "2026-12-07T04:00:00Z"]);
    expect(r.dates).toEqual(["2026-12-05", "2026-12-06"]);
  });
  it("the night the clocks go BACK at midnight (Havana, 1 Nov 2026): a 23:30 reminder is sent once although 00:30 happens twice", async () => {
    const r = await runs("America/Havana", "23:30:00", ["2026-11-01T03:30:00Z", "2026-11-01T04:30:00Z", "2026-11-01T05:30:00Z", "2026-11-01T06:30:00Z"]);
    expect(r.sentAt).toEqual(["2026-11-01T03:30:00Z"]);
    expect(r.dates).toEqual(["2026-10-31"]);
  });
  it("the night the clocks go FORWARD over a reminder time (Havana, 8 Mar 2026: 00:00 becomes 01:00): a 00:30 reminder is sent once, at the first run after the jump", async () => {
    const r = await runs("America/Havana", "00:30:00", ["2026-03-08T04:45:00Z", "2026-03-08T05:00:00Z", "2026-03-08T05:30:00Z", "2026-03-08T06:30:00Z"]);
    expect(r.sentAt).toEqual(["2026-03-08T05:00:00Z"]);
    expect(r.dates).toEqual(["2026-03-08"]);
  });
  it("the hour that repeats in Chicago (1 Nov 2026, 01:30 twice): a 01:30 reminder is sent once", async () => {
    const r = await runs("America/Chicago", "01:30:00", ["2026-11-01T06:30:00Z", "2026-11-01T07:30:00Z", "2026-11-01T08:30:00Z"]);
    expect(r.sentAt).toEqual(["2026-11-01T06:30:00Z"]);
    expect(r.dates).toEqual(["2026-11-01"]);
  });
});

describe("dispatchDueCardNotifications with many people", () => {
  const person = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`;
  function crowd(n: number, perPerson = { enabled: true, time: "19:00:00" }) {
    const db = new FakeDb();
    db.seed("push_subscriptions", Array.from({ length: n }, (_, i) => dev(person(i), `p${i}.push.example.net`)));
    db.seed("profiles", Array.from({ length: n }, (_, i) => ({ user_id: person(i), timezone: TZ })));
    db.seed("user_settings", Array.from({ length: n }, (_, i) => ({ user_id: person(i), notification_enabled: perPerson.enabled, notification_time: perPerson.time })));
    db.seed("due_card_notification_log", []);
    enforceUnique(db, "due_card_notification_log", ["user_id", "sent_date"]);
    return db;
  }
  it("1250 people: lists in a request stay at or under 100 ids, an answer is never cut at 1000 rows, and every person is told exactly once", async () => {
    const db = crowd(1250);
    const seen = postgrestLike(db);
    const sender = vi.fn<PushSender>().mockResolvedValue(undefined);
    const r = await dispatchDueCardNotifications(db as unknown as SupabaseClient, NOW, { sender, vapid: VAPID }, { budgetMs: 1e9 });
    expect(r).toEqual({ checked: 1250, sent: 1250, failed: 0, deferred: 0 });
    expect(seen.longestIn).toBeLessThanOrEqual(GROUP_SIZE);
    expect(seen.longestIn).toBeGreaterThan(0);
    expect(new Set(sender.mock.calls.map((c) => c[0].endpoint)).size).toBe(1250);
    expect(db.tables.due_card_notification_log).toHaveLength(1250);
  });
  it("a second run in the same window does not look at anyone again (no card count, no send)", async () => {
    const db = crowd(250);
    const sender = vi.fn<PushSender>().mockResolvedValue(undefined);
    await dispatchDueCardNotifications(db as unknown as SupabaseClient, NOW, { sender, vapid: VAPID });
    countDueCards.mockClear();
    sender.mockClear();
    const r = await dispatchDueCardNotifications(db as unknown as SupabaseClient, new Date(NOW.getTime() + 15 * 60_000), { sender, vapid: VAPID });
    expect(r).toEqual({ checked: 250, sent: 0, failed: 0, deferred: 0 });
    expect(countDueCards).not.toHaveBeenCalled();
    expect(sender).not.toHaveBeenCalled();
  });
  it("more than 10000 device rows are all listed (nobody is dropped past a page limit)", async () => {
    const db = new FakeDb();
    // 1100 people with 10 devices each = 11000 device rows
    const rows = Array.from({ length: 1100 }, (_, i) => Array.from({ length: 10 }, (_, d) => dev(person(i), `p${i}-${d}.push.example.net`))).flat();
    db.seed("push_subscriptions", rows);
    db.seed("profiles", Array.from({ length: 1100 }, (_, i) => ({ user_id: person(i), timezone: TZ })));
    db.seed("user_settings", []);
    db.seed("due_card_notification_log", []);
    postgrestLike(db);
    const sender = vi.fn<PushSender>().mockResolvedValue(undefined);
    const r = await dispatchDueCardNotifications(db as unknown as SupabaseClient, NOW, { sender, vapid: VAPID }, { budgetMs: 1e9 });
    expect(r.checked).toBe(1100);
    expect(r.sent).toBe(1100);
  });
  it("time runs out: no new person is started, the people left have NO claim row, and the next run goes on until everyone has been told once", async () => {
    const db = crowd(250);
    let t = 0;
    countDueCards.mockImplementation(async () => {
      t += 1; // each person costs one "millisecond"
      return 5;
    });
    const sender = vi.fn<PushSender>().mockResolvedValue(undefined);
    const run = () => dispatchDueCardNotifications(db as unknown as SupabaseClient, NOW, { sender, vapid: VAPID }, { budgetMs: 120, concurrency: 1, clock: () => t });
    t = 0;
    const first = await run();
    expect(first).toMatchObject({ checked: 200, sent: 120, failed: 0, deferred: 130 }); // the third group of 100 people was not even looked at
    expect(db.tables.due_card_notification_log).toHaveLength(120); // the 130 left out have no claim row
    t = 0;
    const second = await run();
    expect(second).toMatchObject({ sent: 120, deferred: 10 });
    t = 0;
    const third = await run();
    expect(third).toMatchObject({ sent: 10, deferred: 0 });
    expect(db.tables.due_card_notification_log).toHaveLength(250);
    expect(new Set(sender.mock.calls.map((c) => c[0].endpoint)).size).toBe(250); // each person once, none twice
    expect(sender).toHaveBeenCalledTimes(250);
  });
  it("time runs out exactly between two groups of people: the next group is not even looked up, and all of it is counted as deferred", async () => {
    const db = crowd(250);
    let t = 0;
    countDueCards.mockImplementation(async () => {
      t += 1;
      return 5;
    });
    const seen = postgrestLike(db);
    const sender = vi.fn<PushSender>().mockResolvedValue(undefined);
    const r = await dispatchDueCardNotifications(db as unknown as SupabaseClient, NOW, { sender, vapid: VAPID }, { budgetMs: GROUP_SIZE, concurrency: 1, clock: () => t });
    expect(r).toEqual({ checked: GROUP_SIZE, sent: GROUP_SIZE, failed: 0, deferred: 150 });
    expect(db.tables.due_card_notification_log).toHaveLength(GROUP_SIZE);
    expect(seen.longestIn).toBeLessThanOrEqual(GROUP_SIZE);
  });
  it("two window dates in ONE group: a person told yesterday is still told today (the 'already told' list is per person AND date)", async () => {
    const X = person(1); // UTC, 22:00 reminder: at 00:30 UTC its window began on 5 December
    const Y = person(2); // Tokyo, 09:00 reminder: at 00:30 UTC (09:30 there) its window began on 6 December; told on 5 December already
    const db = new FakeDb();
    db.seed("push_subscriptions", [dev(X, "x.push.example.net"), dev(Y, "y.push.example.net")]);
    db.seed("profiles", [{ user_id: X, timezone: "UTC" }, { user_id: Y, timezone: "Asia/Tokyo" }]);
    db.seed("user_settings", [{ user_id: X, notification_enabled: true, notification_time: "22:00:00" }, { user_id: Y, notification_enabled: true, notification_time: "09:00:00" }]);
    db.seed("due_card_notification_log", [{ user_id: Y, sent_date: "2026-12-05" }]);
    enforceUnique(db, "due_card_notification_log", ["user_id", "sent_date"]);
    const sender = vi.fn<PushSender>().mockResolvedValue(undefined);
    const r = await dispatchDueCardNotifications(db as unknown as SupabaseClient, new Date("2026-12-06T00:30:00Z"), { sender, vapid: VAPID });
    expect(r).toEqual({ checked: 2, sent: 2, failed: 0, deferred: 0 });
    expect(sender.mock.calls.map((c) => c[0].endpoint).sort()).toEqual(["https://x.push.example.net/send/1", "https://y.push.example.net/send/1"]);
    expect(db.tables.due_card_notification_log.map((row) => `${row.user_id === X ? "X" : "Y"} ${row.sent_date}`).sort()).toEqual(["X 2026-12-05", "Y 2026-12-05", "Y 2026-12-06"]);
  });
  it("the default is five people at a time: 20 slow people never have more than five sends open (and do use five)", async () => {
    const db = crowd(20);
    let running = 0;
    let most = 0;
    const sender: PushSender = async () => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 15));
      running--;
    };
    const r = await dispatchDueCardNotifications(db as unknown as SupabaseClient, NOW, { sender, vapid: VAPID }); // no options: the defaults
    expect(r.sent).toBe(20);
    expect(most).toBe(5);
    expect(DEFAULT_CONCURRENCY).toBe(5);
  });
  it("tells a few people at the same time, never more than the limit", async () => {
    const db = crowd(40);
    let running = 0;
    let most = 0;
    const sender: PushSender = async () => {
      running++;
      most = Math.max(most, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
    };
    const r = await dispatchDueCardNotifications(db as unknown as SupabaseClient, NOW, { sender, vapid: VAPID }, { concurrency: 4 });
    expect(r.sent).toBe(40);
    expect(most).toBeGreaterThan(1);
    expect(most).toBeLessThanOrEqual(4);
  });
});
