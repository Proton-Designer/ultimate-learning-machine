/**
 * The notification flows on a local throwaway database, as DIFFERENT people (scripts/test-notifications.sh).
 *
 * REAL: the database (all three migrations: row security, the claim tables' unique rules, the device-limit trigger), PostgREST, and the
 * app's own code (lib/notifications/*) called with each person's own database client, or with the service-role client where the app uses it
 * (the claim rows and the daily send). FAKED: only the push sender (it records what it was asked to send; no push service, no keys).
 *
 * Covered: save, remove, sign-out (what the sign-out form's server call does), two saves at the same moment, the claim rows (book ready,
 * cards due), the daily send in each person's OWN time zone, a person who must not be told, and two people who must not see each other's rows.
 */
import { PostgrestClient } from "@supabase/postgrest-js";
import type { SupabaseClient } from "@supabase/supabase-js";
import { execFile, execFileSync } from "node:child_process";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { signJwt } from "../integration/fake-services";
import type { PushSender } from "@/lib/notifications/send-push";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn(), revalidateTag: vi.fn() }));

const CONTAINER = process.env.ULM_NT_DB_CONTAINER ?? "";
const PORT = Number(process.env.ULM_NT_REST_PORT ?? 0);
const SECRET = process.env.ULM_NT_JWT_SECRET ?? "";

// five people: A (Chicago, two devices), B (Tokyo), C (nothing due), D (reminder switched off), F (fills up devices)
const A = "aaaaaaaa-4444-4000-8000-00000000000a";
const B = "bbbbbbbb-4444-4000-8000-00000000000b";
const C = "cccccccc-4444-4000-8000-00000000000c";
const D = "dddddddd-4444-4000-8000-00000000000d";
const F = "ffffffff-4444-4000-8000-00000000000f";
const PEOPLE = [A, B, C, D, F];
const VAPID = { publicKey: "B".repeat(87), privateKey: "p".repeat(43), subject: "mailto:owner@example.test" };
const KEY = "B".repeat(87);
const AUTH = "a".repeat(22);
const device = (name: string) => `https://push.example.net/send/${name}`;
const sub = (name: string) => ({ endpoint: device(name), keys: { p256dh: KEY, auth: AUTH } });

function psql(sql: string): string {
  return execFileSync("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-v", "ON_ERROR_STOP=1", "-c", sql], { encoding: "utf8" }).trim();
}
/** SQL run as one signed-in person (row security applies), like the app's own client would. */
function psqlAs(id: string, sql: string): string {
  return psql(`begin; set local role authenticated; select set_config('request.jwt.claims', '{"sub":"${id}","role":"authenticated"}', true), set_config('request.jwt.claim.sub', '${id}', true); ${sql}; commit;`);
}
const url = `http://127.0.0.1:${PORT}`;
const clientFor = (claims: Record<string, unknown>) => new PostgrestClient(url, { headers: { Authorization: `Bearer ${signJwt(SECRET, claims)}` } }) as unknown as SupabaseClient;
const asPerson = (id: string) => clientFor({ sub: id, role: "authenticated" });
const num = (sql: string) => Number(psql(sql));

let core: typeof import("@/lib/notifications/subscriptions");
let due: typeof import("@/lib/notifications/due-card-notification");
let ready: typeof import("@/lib/notifications/book-ready-notification");
let push: typeof import("@/lib/notifications/send-push");
let service: SupabaseClient;
let db: Record<string, SupabaseClient>;

type Sent = { endpoint: string; payload: { title: string; body: string; url: string } };
let sent: Sent[] = [];
const recordingSender: PushSender = async (target, payload) => {
  sent.push({ endpoint: target.endpoint, payload: JSON.parse(payload) });
};
const failingSender: PushSender = async () => {
  throw Object.assign(new Error("push service down"), { statusCode: 500 });
};
/** 410 for the named devices (gone), a normal send for the rest. */
const goneSender =
  (...gone: string[]): PushSender =>
  async (target, payload, vapid) => {
    if (gone.includes(target.endpoint)) throw Object.assign(new Error("gone"), { statusCode: 410 });
    return recordingSender(target, payload, vapid);
  };
const deps = (sender: PushSender) => ({ sender, vapid: VAPID });
const names = () => sent.map((s) => s.endpoint.split("/").pop()).sort();

const T0 = "2026-12-01T00:00:00Z"; // every due card was due before any instant used below
const card = (n: number) => `c0000000-4444-4000-8000-${String(n).padStart(12, "0")}`;
const BOOK_A = "a1000000-4444-4000-8000-00000000000a";
const BOOK_A_HIDDEN = "a1000001-4444-4000-8000-00000000000a";
const BOOK_B = "b1000000-4444-4000-8000-00000000000b";
const BOOK_D = "d1000000-4444-4000-8000-00000000000d";

/** A person's book with cards; each card gets a card_states row that is due at T0 (state review). */
function seedBook(owner: string, bookId: string, title: string, cards: string[]) {
  const sec = bookId.replace(/^(.{8})-.{4}/, "$1-0001");
  const chunk = bookId.replace(/^(.{8})-.{4}/, "$1-0002");
  const lesson = bookId.replace(/^(.{8})-.{4}/, "$1-0003");
  psqlAs(
    owner,
    `insert into public.books (id, title, status) values ('${bookId}', '${title}', 'ready');
     insert into public.book_sections (id, book_id, title) values ('${sec}', '${bookId}', 'S');
     insert into public.source_chunks (id, book_id, section_id, text) values ('${chunk}', '${bookId}', '${sec}', 'text');
     insert into public.lessons (id, book_id, section_id, source_chunk_id, title, provenance_quote) values ('${lesson}', '${bookId}', '${sec}', '${chunk}', 'L', 'q');
     ${cards.map((c) => `insert into public.cards (id, lesson_id, book_id, prompt_type, prompt, answer) values ('${c}', '${lesson}', '${bookId}', 'free_recall', 'Q?', 'A.'); insert into public.card_states (card_id) values ('${c}')`).join(";\n")}`,
  );
  for (const c of cards) psql(`update public.card_states set state = 'review', due_at = '${T0}', stability = 3, difficulty = 5, reps = 2 where card_id = '${c}'`);
}

beforeAll(async () => {
  expect(CONTAINER, "run this through scripts/test-notifications.sh").not.toBe("");
  vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", VAPID.publicKey);
  vi.stubEnv("VAPID_PRIVATE_KEY", VAPID.privateKey);
  vi.stubEnv("VAPID_SUBJECT", VAPID.subject);
  core = await import("@/lib/notifications/subscriptions");
  due = await import("@/lib/notifications/due-card-notification");
  ready = await import("@/lib/notifications/book-ready-notification");
  push = await import("@/lib/notifications/send-push");
  service = clientFor({ role: "service_role" });
  db = Object.fromEntries(PEOPLE.map((p) => [p, asPerson(p)]));

  psql(`insert into auth.users (id, aud, role, email) values ${PEOPLE.map((p, i) => `('${p}', 'authenticated', 'authenticated', 'nt${i}@test.invalid')`).join(", ")}`);
  const zone: Record<string, string> = { [A]: "America/Chicago", [B]: "Asia/Tokyo", [C]: "UTC", [D]: "UTC", [F]: "UTC" };
  const at: Record<string, string> = { [A]: "19:00", [B]: "19:00", [C]: "01:00", [D]: "01:00", [F]: "19:00" };
  for (const p of PEOPLE) {
    psql(`insert into public.profiles (user_id, display_name, timezone) values ('${p}', 'P', '${zone[p]}')`);
    psql(`insert into public.user_settings (user_id, notification_enabled, notification_time) values ('${p}', ${p !== D}, '${at[p]}')`);
  }
  // A: two due cards in a visible book. A paused card, a card not due yet and a due card in a HIDDEN book are not counted (so A has 2).
  seedBook(A, BOOK_A, "A book", [card(1), card(2), card(3), card(4)]);
  psql(`update public.cards set suspended_at = now(), suspended_reason = 'promotion_adopted' where id = '${card(3)}'`);
  psql(`update public.card_states set due_at = '2027-01-01T00:00:00Z' where card_id = '${card(4)}'`);
  seedBook(A, BOOK_A_HIDDEN, "A hidden book", [card(5)]);
  psql(`update public.books set deleted_at = now() where id = '${BOOK_A_HIDDEN}'`);
  seedBook(B, BOOK_B, "B book", [card(6)]);
  seedBook(D, BOOK_D, "D book", [card(7)]);
  // C has no card at all
});

afterAll(() => {
  if (CONTAINER) psql(`delete from auth.users where id in (${PEOPLE.map((p) => `'${p}'`).join(", ")})`);
});

beforeEach(() => {
  sent = [];
});

describe("save, remove and sign-out: a person's own devices only", () => {
  it("a checked device is stored as the caller's own row; the same device again refreshes it (no second row)", async () => {
    expect(await core.saveSubscriptionCore(db[A], A, sub("a-phone"))).toEqual({ ok: true });
    expect(await core.saveSubscriptionCore(db[A], A, { ...sub("a-phone"), keys: { p256dh: "C".repeat(87), auth: "d".repeat(22) } })).toEqual({ ok: true });
    expect(psql(`select user_id || ' ' || p256dh from public.push_subscriptions where endpoint = '${device("a-phone")}'`)).toBe(`${A} ${"C".repeat(87)}`);
    expect(num(`select count(*) from public.push_subscriptions where user_id = '${A}'`)).toBe(1);
  });

  it("an unchecked device (private address, http, bad keys) is refused and nothing is stored", async () => {
    for (const bad of [{ ...sub("x"), endpoint: "https://127.0.0.1/x" }, { ...sub("x"), endpoint: "http://push.example.net/x" }, { ...sub("x"), keys: { p256dh: "short", auth: AUTH } }]) {
      expect((await core.saveSubscriptionCore(db[A], A, bad)).ok).toBe(false);
    }
    expect(num(`select count(*) from public.push_subscriptions where user_id = '${A}'`)).toBe(1);
  });

  it("a second device for the same person; another person sees none of them and removes none of them", async () => {
    expect(await core.saveSubscriptionCore(db[A], A, sub("a-laptop"))).toEqual({ ok: true });
    expect((await core.getNotificationStateCore(db[B], B)).deviceCount).toBe(0);
    expect(await core.getNotificationStateCore(db[A], A)).toMatchObject({ configured: true, deviceCount: 2 });
    // B asks for A's rows by name: row security shows none
    const peek = await db[B].from("push_subscriptions").select("endpoint").eq("user_id", A);
    expect(peek.data).toEqual([]);
    // B asks to remove A's device by its address: nothing is removed (and it is not an error either)
    expect(await core.removeSubscriptionCore(db[B], B, device("a-phone"))).toEqual({ ok: true });
    expect(num(`select count(*) from public.push_subscriptions where user_id = '${A}'`)).toBe(2);
    // B cannot write a row for A either
    const forged = await db[B].from("push_subscriptions").insert({ user_id: A, endpoint: device("forged"), p256dh: KEY, auth_key: AUTH });
    expect(forged.error).not.toBeNull();
    expect(num(`select count(*) from public.push_subscriptions where endpoint = '${device("forged")}'`)).toBe(0);
  });

  it("sign-out: the server row goes, nothing more is sent to that device, and the next person on that browser can turn theirs on", async () => {
    expect(await core.saveSubscriptionCore(db[B], B, sub("shared-browser"))).toEqual({ ok: true });
    // before sign-out: the same browser cannot be taken by someone else (the address is unique)
    expect(await core.saveSubscriptionCore(db[C], C, sub("shared-browser"))).toMatchObject({ ok: false, message: expect.stringContaining("another account") });
    expect(psql(`select user_id from public.push_subscriptions where endpoint = '${device("shared-browser")}'`)).toBe(B);
    // B signs out: the sign-out form calls removePushSubscription for this browser's address
    expect(await core.removeSubscriptionCore(db[B], B, device("shared-browser"))).toEqual({ ok: true });
    expect(num(`select count(*) from public.push_subscriptions where endpoint = '${device("shared-browser")}'`)).toBe(0);
    // a send to B after that reaches no such device
    expect(await push.sendPushToUser(service, B, { title: "t", body: "b", url: "/review" }, deps(recordingSender))).toMatchObject({ configured: true, total: 0, delivered: 0 });
    expect(sent).toEqual([]);
    // C is now on that browser
    expect(await core.saveSubscriptionCore(db[C], C, sub("shared-browser"))).toEqual({ ok: true });
    expect(psql(`select user_id from public.push_subscriptions where endpoint = '${device("shared-browser")}'`)).toBe(C);
    expect(await core.removeSubscriptionCore(db[C], C, device("shared-browser"))).toEqual({ ok: true });
  });
});

describe("at most 10 devices per person, also when two saves arrive at the same moment", () => {
  const LIMIT_TEXT = "Notifications are already on for 10 devices. Turn one off first.";

  it("ten fit, the eleventh is refused in plain words, and nothing is stored for it", async () => {
    for (let i = 1; i <= 10; i++) expect(await core.saveSubscriptionCore(db[F], F, sub(`f-${i}`))).toEqual({ ok: true });
    expect(await core.saveSubscriptionCore(db[F], F, sub("f-11"))).toEqual({ ok: false, message: LIMIT_TEXT });
    expect(num(`select count(*) from public.push_subscriptions where user_id = '${F}'`)).toBe(10);
    // an existing device may still refresh at the limit; another person is not affected
    expect(await core.saveSubscriptionCore(db[F], F, sub("f-1"))).toEqual({ ok: true });
    expect(await core.saveSubscriptionCore(db[B], B, sub("b-after-f"))).toEqual({ ok: true });
    expect(await core.removeSubscriptionCore(db[B], B, device("b-after-f"))).toEqual({ ok: true });
  });

  it("two DIFFERENT people saving at the same moment: neither is refused", async () => {
    for (let round = 1; round <= 3; round++) {
      const results = await Promise.all([core.saveSubscriptionCore(db[B], B, sub(`pair-${round}-b`)), core.saveSubscriptionCore(db[C], C, sub(`pair-${round}-c`))]);
      expect(results, `round ${round}`).toEqual([{ ok: true }, { ok: true }]);
    }
    psql(`delete from public.push_subscriptions where endpoint like '%/pair-%'`);
  });

  it("the lock is per person: while one person's lock is held, that person's save waits and another person's save does not", async () => {
    // a second database session holds B's device lock (the same key the trigger takes) for about 4 seconds
    const holder = new Promise<void>((resolve) => {
      execFile("docker", ["exec", CONTAINER, "psql", "-U", "postgres", "-X", "-At", "-c", `begin; select pg_advisory_xact_lock(hashtextextended('push_devices:${B}', 0)); select pg_sleep(4); commit;`], () => resolve());
    });
    await new Promise((r) => setTimeout(r, 1200)); // the holder has the lock by now
    const t0 = performance.now();
    const other = await core.saveSubscriptionCore(db[C], C, sub("lock-c"));
    const otherMs = performance.now() - t0;
    expect(other).toEqual({ ok: true });
    expect(otherMs, "another person's save must not wait for B's lock (a lock shared by everyone would)").toBeLessThan(1500);
    const t1 = performance.now();
    const same = await core.saveSubscriptionCore(db[B], B, sub("lock-b"));
    const sameMs = performance.now() - t1;
    expect(same).toEqual({ ok: true });
    expect(sameMs, "B's own save waits for B's lock (the trigger really takes this person's lock)").toBeGreaterThan(1200);
    await holder;
    psql(`delete from public.push_subscriptions where endpoint like '%/lock-%'`);
  });

  it("two saves at the same moment with nine devices stored: exactly one is accepted, the person ends with exactly 10", async () => {
    psql(`delete from public.push_subscriptions where user_id = '${F}' and endpoint = '${device("f-10")}'`); // nine left
    for (let round = 1; round <= 5; round++) {
      const results = await Promise.all([core.saveSubscriptionCore(db[F], F, sub(`race-${round}-a`)), core.saveSubscriptionCore(db[F], F, sub(`race-${round}-b`))]);
      expect(results.filter((r) => r.ok), `round ${round}`).toHaveLength(1);
      expect(results.find((r) => !r.ok), `round ${round}`).toEqual({ ok: false, message: LIMIT_TEXT });
      expect(num(`select count(*) from public.push_subscriptions where user_id = '${F}'`), `round ${round}`).toBe(10);
      psql(`delete from public.push_subscriptions where user_id = '${F}' and endpoint like '%/race-%'`); // back to nine
    }
    psql(`delete from public.push_subscriptions where user_id = '${F}'`);
  });
});

describe("book ready: told once per book, nothing said about its contents, a failed send does not use up the claim", () => {
  it("one message per device of THIS person, with no book text or title, and a link to the book", async () => {
    await ready.notifyBookReady(service, A, BOOK_A, deps(recordingSender));
    expect(names()).toEqual(["a-laptop", "a-phone"]);
    for (const s of sent) {
      expect(s.payload).toEqual({ title: "Your book is ready", body: "Open it to start reading or reviewing.", url: `/library/${BOOK_A}` });
      expect(JSON.stringify(s.payload)).not.toContain("A book");
    }
    expect(num(`select count(*) from public.book_ready_notification_log where book_id = '${BOOK_A}' and user_id = '${A}'`)).toBe(1);
  });

  it("the same book again: nothing more is sent, still one claim row (also when two runs start at once)", async () => {
    await Promise.all([ready.notifyBookReady(service, A, BOOK_A, deps(recordingSender)), ready.notifyBookReady(service, A, BOOK_A, deps(recordingSender))]);
    expect(sent).toEqual([]);
    expect(num(`select count(*) from public.book_ready_notification_log where book_id = '${BOOK_A}'`)).toBe(1);
  });

  it("a hidden book and another person's book are never notified about", async () => {
    await ready.notifyBookReady(service, A, BOOK_A_HIDDEN, deps(recordingSender));
    await ready.notifyBookReady(service, A, BOOK_B, deps(recordingSender)); // B's book, named as A's
    expect(sent).toEqual([]);
    expect(num(`select count(*) from public.book_ready_notification_log where book_id in ('${BOOK_A_HIDDEN}', '${BOOK_B}')`)).toBe(0);
  });

  it("when nothing could be delivered the claim is released, so a later run still tells them", async () => {
    expect(await core.saveSubscriptionCore(db[B], B, sub("b-phone"))).toEqual({ ok: true });
    await ready.notifyBookReady(service, B, BOOK_B, deps(failingSender));
    expect(num(`select count(*) from public.book_ready_notification_log where book_id = '${BOOK_B}'`)).toBe(0);
    await ready.notifyBookReady(service, B, BOOK_B, deps(recordingSender));
    expect(names()).toEqual(["b-phone"]);
    expect(num(`select count(*) from public.book_ready_notification_log where book_id = '${BOOK_B}'`)).toBe(1);
  });
});

describe("the daily 'cards are due' send: each person's own time zone, once a day, quiet at zero", () => {
  // 2026-12-03 01:30 UTC = 19:30 on 2 December in Chicago (A's 19:00 reminder has come), 10:30 on 3 December in Tokyo (B's has not)
  const T1 = new Date("2026-12-03T01:30:00Z");
  // 10:30 UTC = 19:30 on 3 December in Tokyo (B's reminder has come); 04:30 in Chicago (A's has not)
  const T2 = new Date("2026-12-03T10:30:00Z");

  it("at A's local evening: A is told once per device with the right number; B (Tokyo, still morning) is not; C has nothing due; D switched it off", async () => {
    expect(await core.saveSubscriptionCore(db[C], C, sub("c-phone"))).toEqual({ ok: true });
    expect(await core.saveSubscriptionCore(db[D], D, sub("d-phone"))).toEqual({ ok: true });
    const r = await due.dispatchDueCardNotifications(service, T1, deps(recordingSender));
    expect(r).toEqual({ checked: 2, sent: 1, failed: 0, deferred: 0 }); // A and C are in their window; D is switched off; B's window is not open
    expect(names()).toEqual(["a-laptop", "a-phone"]);
    // hidden, paused and not-yet-due cards are not counted
    for (const s of sent) expect(s.payload).toEqual({ title: "Cards are due", body: "2 cards are ready to review.", url: "/review" });
    // the claim is for A's LOCAL date (2 December), not the UTC date; nothing is recorded for the quiet person or the one who switched it off
    expect(psql(`select user_id || ' ' || sent_date from public.due_card_notification_log order by user_id`)).toBe(`${A} 2026-12-02`);
  });

  it("the same evening again (two hours later, and two runs at once): nothing more for A", async () => {
    const later = new Date(T1.getTime() + 2 * 3600_000); // 21:30 in Chicago, still inside the 3 hour window and still 2 December
    await Promise.all([due.dispatchDueCardNotifications(service, later, deps(recordingSender)), due.dispatchDueCardNotifications(service, later, deps(recordingSender))]);
    expect(sent).toEqual([]);
    expect(num(`select count(*) from public.due_card_notification_log where user_id = '${A}'`)).toBe(1);
  });

  it("B's evening: a failed send gives nothing and keeps the day open; a gone device (410) is removed; then B is told once", async () => {
    expect(await core.saveSubscriptionCore(db[B], B, sub("b-gone"))).toEqual({ ok: true });
    const failed = await due.dispatchDueCardNotifications(service, T2, deps(failingSender));
    expect(failed).toMatchObject({ sent: 0, failed: 0 });
    expect(num(`select count(*) from public.due_card_notification_log where user_id = '${B}'`)).toBe(0);
    expect(num(`select count(*) from public.push_subscriptions where user_id = '${B}'`)).toBe(2); // a failure that is not "gone" keeps the device
    const ok = await due.dispatchDueCardNotifications(service, T2, deps(goneSender(device("b-gone"))));
    expect(ok).toMatchObject({ sent: 1 });
    expect(names()).toEqual(["b-phone"]);
    expect(sent[0].payload).toEqual({ title: "Cards are due", body: "1 card is ready to review.", url: "/review" });
    expect(psql(`select endpoint from public.push_subscriptions where user_id = '${B}'`)).toBe(device("b-phone")); // the gone device was removed
    expect(psql(`select sent_date from public.due_card_notification_log where user_id = '${B}'`)).toBe("2026-12-03"); // Tokyo's date
    sent = [];
    await due.dispatchDueCardNotifications(service, T2, deps(recordingSender));
    expect(sent).toEqual([]);
  });

  it("the next local evening A is told again (a new claim row for the new local date)", async () => {
    const next = new Date("2026-12-04T01:30:00Z"); // 19:30 on 3 December in Chicago
    await due.dispatchDueCardNotifications(service, next, deps(recordingSender));
    expect(names()).toEqual(["a-laptop", "a-phone"]);
    expect(psql(`select sent_date from public.due_card_notification_log where user_id = '${A}' order by sent_date`).split("\n")).toEqual(["2026-12-02", "2026-12-03"]);
  });

  it("nothing was ever recorded for the person with nothing due or the one who switched reminders off", () => {
    expect(num(`select count(*) from public.due_card_notification_log where user_id in ('${C}', '${D}')`)).toBe(0);
  });
});

describe("a reminder window that runs past midnight is ONE reminder (UTC and a person's own local time)", () => {
  const claims = (user: string) => psql(`select sent_date from public.due_card_notification_log where user_id = '${user}' order by sent_date`).split("\n").filter(Boolean);
  const run = async (iso: string) => {
    sent = [];
    await due.dispatchDueCardNotifications(service, new Date(iso), deps(recordingSender));
    return names();
  };

  it("UTC: a 22:00 reminder sends at 22:00, not again at 23:59, 00:00 or 00:30, and again the next evening", async () => {
    psql(`update public.user_settings set notification_enabled = true, notification_time = '22:00' where user_id = '${D}'`);
    expect(await run("2026-12-05T22:00:00Z")).toEqual(["d-phone"]);
    for (const iso of ["2026-12-05T23:59:00Z", "2026-12-06T00:00:00Z", "2026-12-06T00:30:00Z", "2026-12-06T00:59:00Z"]) expect(await run(iso), iso).toEqual([]);
    expect(claims(D)).toEqual(["2026-12-05"]); // the day the window STARTED, not the day of the last run
    expect(await run("2026-12-06T22:00:00Z")).toEqual(["d-phone"]);
    expect(claims(D)).toEqual(["2026-12-05", "2026-12-06"]);
  });

  it("local time: a 22:00 reminder in Chicago sends at 22:00 there (04:00 UTC), not again after local midnight (06:00 UTC), and the claim is the local day it started", async () => {
    psql(`update public.user_settings set notification_time = '22:00' where user_id = '${A}'`);
    expect(await run("2026-12-10T04:00:00Z")).toEqual(["a-laptop", "a-phone"]); // 22:00 on 9 December in Chicago
    for (const iso of ["2026-12-10T05:59:00Z", "2026-12-10T06:00:00Z", "2026-12-10T06:30:00Z"]) expect(await run(iso), iso).toEqual([]); // 23:59, 00:00, 00:30 there
    expect(claims(A).filter((d) => d >= "2026-12-09")).toEqual(["2026-12-09"]);
    expect(await run("2026-12-11T04:00:00Z")).toEqual(["a-laptop", "a-phone"]); // the next local evening
    expect(claims(A).filter((d) => d >= "2026-12-09")).toEqual(["2026-12-09", "2026-12-10"]);
    psql(`update public.user_settings set notification_time = '19:00' where user_id = '${A}'`);
  });
});

describe("two people never see each other's claim rows or devices", () => {
  it("each person reads only their own claim rows; nobody signed in can write or delete one", async () => {
    const a = await db[A].from("due_card_notification_log").select("user_id");
    expect((a.data as { user_id: string }[]).length).toBeGreaterThan(0);
    expect((a.data as { user_id: string }[]).every((r) => r.user_id === A)).toBe(true);
    expect((await db[B].from("due_card_notification_log").select("user_id").eq("user_id", A)).data).toEqual([]);
    expect((await db[C].from("book_ready_notification_log").select("book_id")).data).toEqual([]);
    // a signed-in person cannot create a claim row, not even their own: only the app's server side can
    expect((await db[C].from("due_card_notification_log").insert({ user_id: C, sent_date: "2026-12-02" })).error).not.toBeNull();
    // nor delete one
    const before = num(`select count(*) from public.due_card_notification_log where user_id = '${A}'`);
    await db[A].from("due_card_notification_log").delete().eq("user_id", A);
    expect(num(`select count(*) from public.due_card_notification_log where user_id = '${A}'`)).toBe(before);
  });

  it("the device table: each person reads and counts only their own", async () => {
    const mine = await db[A].from("push_subscriptions").select("user_id, endpoint");
    expect((mine.data as { user_id: string }[]).every((r) => r.user_id === A)).toBe(true);
    expect((mine.data as unknown[]).length).toBe(2);
    expect((await core.getNotificationStateCore(db[B], B)).deviceCount).toBe(1);
  });
});
