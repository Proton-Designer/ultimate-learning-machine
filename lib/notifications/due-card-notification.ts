import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { addDaysToDateString, localClockHHMM, localDateString } from "@/lib/date-utils";
import { getDueCheckInsCore } from "@/lib/promotions/read-core";
import { countDueCards } from "@/lib/self-mastery/session/build-session";
import { sendPushToUser, type SendPushDeps } from "./send-push";

/** The "cards are due" message goes out at the person's reminder time (user_settings.notification_time) or in the hours after it. */
export const DUE_WINDOW_MINUTES = 180;
const PAGE = 1000;
/** Only a guard against a loop that never ends: 1000 pages of 1000 device rows. */
const MAX_PAGES = 1000;
/** People are looked up in groups of this size: a list in a request address stays short, and an answer stays far below the 1000-row cut. */
export const GROUP_SIZE = 100;
/** A run stops STARTING new people after this long (the route may run 60 s); the next run (15 minutes later) goes on. */
export const DEFAULT_BUDGET_MS = 40_000;
/** How many people are told at the same time. */
export const DEFAULT_CONCURRENCY = 5;

export type DueNotifyOutcome = "sent" | "quiet" | "already_sent" | "not_delivered";

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "23505";
}

/** How many check-ins are ready ("try a lesson"). A read that fails must not hold back the card reminder: it counts as none, and a later run looks again. */
async function countDueCheckIns(supabase: SupabaseClient, userId: string, timezone: string, now: Date): Promise<number> {
  try {
    return (await getDueCheckInsCore(supabase as Parameters<typeof getDueCheckInsCore>[0], userId, timezone, now)).length;
  } catch (err) {
    console.error("[due-cards] check-ins could not be counted:", err instanceof Error ? err.message : (err as { code?: string })?.code);
    return 0;
  }
}

/** The message: numbers only, no book text and nothing of what is being tried. */
function reminder(cards: number, checkIns: number): { title: string; body: string; url: string } {
  const cardWords = cards === 1 ? "1 card is ready to review." : `${cards} cards are ready to review.`;
  const checkWords = checkIns === 1 ? "1 thing you tried is ready for a check-in." : `${checkIns} things you tried are ready for a check-in.`;
  if (checkIns === 0) return { title: "Cards are due", body: cardWords, url: "/review" };
  if (cards === 0) return { title: checkIns === 1 ? "A check-in is due" : "Check-ins are due", body: checkWords, url: "/review" };
  return { title: "Cards are due", body: `${cardWords} ${checkWords}`, url: "/review" };
}

/**
 * One person's daily "something is due" push: cards to review, check-ins to answer, or both. Quiet (nothing sent, nothing recorded) when neither is due. At most one a day: the claim row
 * (due_card_notification_log, unique on user_id + `claimDate`) is written after the count shows something is due and BEFORE
 * sending, so two runs at once cannot both send; if nothing was delivered the claim is released so a later run can try again. The message
 * has numbers and a link to the review page (which shows both), no book text. Cards of hidden books and paused cards are not counted (countDueCards), nor
 * check-ins of hidden books or ones answered "still testing" a short while ago (getDueCheckInsCore).
 */
export async function notifyDueCards(
  supabase: SupabaseClient,
  userId: string,
  timezone: string,
  now: Date,
  deps: SendPushDeps = {},
  /**
   * The day this reminder belongs to. The dispatcher passes the person's LOCAL date on which the reminder window STARTED (reminderWindowDate),
   * so a window that runs past midnight is still one day's reminder. Without it: the person's local date now.
   */
  claimDate: string = localDateString(now, timezone),
): Promise<DueNotifyOutcome> {
  const due = await countDueCards(supabase as Parameters<typeof countDueCards>[0], userId, now);
  const checkIns = await countDueCheckIns(supabase, userId, timezone, now);
  if (due === 0 && checkIns === 0) return "quiet";

  const sentDate = claimDate;
  const { error: claimError } = await supabase.from("due_card_notification_log").insert({ user_id: userId, sent_date: sentDate });
  if (claimError) {
    if (isUniqueViolation(claimError)) return "already_sent";
    throw claimError;
  }

  let delivered = 0;
  try {
    const result = await sendPushToUser(supabase, userId, reminder(due, checkIns), deps);
    delivered = result.delivered;
  } finally {
    if (delivered === 0) {
      const { error: releaseError } = await supabase.from("due_card_notification_log").delete().eq("user_id", userId).eq("sent_date", sentDate);
      if (releaseError) console.error("[notifyDueCards] could not release the claim for", userId, releaseError.message);
    }
  }
  return delivered > 0 ? "sent" : "not_delivered";
}

function minutesOf(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/**
 * The person's local DATE on which the reminder window that contains `now` started, or null when `now` is outside the window
 * [reminder time, reminder time + DUE_WINDOW_MINUTES) on the person's clock. A window that starts at 22:00 on 5 December and runs
 * past midnight is "5 December" at 22:00, at 23:59 and at 00:30 on the 6th: one reminder, not two.
 */
export function reminderWindowDate(now: Date, timezone: string, notificationTime: string): string | null {
  const at = minutesOf(notificationTime);
  const clock = minutesOf(localClockHHMM(now, timezone));
  if (at === null || clock === null) return null;
  const since = (clock - at + 1440) % 1440;
  if (since >= DUE_WINDOW_MINUTES) return null;
  const today = localDateString(now, timezone);
  return clock >= at ? today : addDaysToDateString(today, -1);
}

/** True inside [reminder time, reminder time + DUE_WINDOW_MINUTES) on the person's clock. */
export function isInReminderWindow(now: Date, timezone: string, notificationTime: string): boolean {
  return reminderWindowDate(now, timezone, notificationTime) !== null;
}

export interface DispatchResult {
  /** People whose reminder is on and whose window is open (including those already told today). */
  checked: number;
  sent: number;
  failed: number;
  /** People not looked at or not started because the run's time ran out; the next run goes on with them. They have no claim row. */
  deferred: number;
}

export interface DispatchOptions {
  /** Stop starting new people after this many milliseconds (default DEFAULT_BUDGET_MS). */
  budgetMs?: number;
  /** How many people are told at the same time (default DEFAULT_CONCURRENCY). */
  concurrency?: number;
  /** The clock used for the budget, in milliseconds (default Date.now). Tests pass their own. */
  clock?: () => number;
}

function validZone(tz: string | null | undefined): string {
  if (!tz) return "UTC";
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return "UTC";
  }
}

/** Every person who has at least one device, in id order, read page by page. */
async function listPeopleWithDevices(supabase: SupabaseClient): Promise<string[]> {
  const users = new Set<string>();
  for (let page = 0; ; page++) {
    if (page >= MAX_PAGES) throw new Error("Too many notification devices to list.");
    const { data, error } = await supabase.from("push_subscriptions").select("user_id").order("user_id", { ascending: true }).range(page * PAGE, page * PAGE + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as { user_id: string }[];
    for (const r of rows) users.add(r.user_id);
    if (rows.length < PAGE) break;
  }
  return [...users];
}

interface Candidate {
  userId: string;
  zone: string;
  windowDate: string;
}

/**
 * The timer's run (service-role client): every person with at least one device, who has not turned reminders off, whose reminder window is
 * open and who has not already been told for this window, gets their own notifyDueCards. People are read in groups of GROUP_SIZE, a few
 * are told at the same time, and no new person is started once the run's time budget is used up (the next run goes on; those people have no
 * claim row, so nothing is lost). One person's failure never stops the others. Nothing is sent when the keys are not set up.
 */
export async function dispatchDueCardNotifications(supabase: SupabaseClient, now: Date, deps: SendPushDeps = {}, options: DispatchOptions = {}): Promise<DispatchResult> {
  const result: DispatchResult = { checked: 0, sent: 0, failed: 0, deferred: 0 };
  const clock = options.clock ?? Date.now;
  const deadline = clock() + (options.budgetMs ?? DEFAULT_BUDGET_MS);
  const concurrency = Math.max(1, options.concurrency ?? DEFAULT_CONCURRENCY);
  const ids = await listPeopleWithDevices(supabase);

  for (let from = 0; from < ids.length; from += GROUP_SIZE) {
    if (clock() >= deadline) {
      result.deferred += ids.length - from;
      break;
    }
    const group = ids.slice(from, from + GROUP_SIZE);
    const [{ data: profiles, error: pErr }, { data: settings, error: sErr }] = await Promise.all([
      supabase.from("profiles").select("user_id, timezone").in("user_id", group),
      supabase.from("user_settings").select("user_id, notification_enabled, notification_time").in("user_id", group),
    ]);
    if (pErr) throw pErr;
    if (sErr) throw sErr;
    const tz = new Map(((profiles ?? []) as { user_id: string; timezone: string | null }[]).map((p) => [p.user_id, validZone(p.timezone)]));
    const prefs = new Map(((settings ?? []) as { user_id: string; notification_enabled: boolean; notification_time: string }[]).map((s) => [s.user_id, s]));

    const inWindow: Candidate[] = [];
    for (const userId of group) {
      const pref = prefs.get(userId);
      if (pref && pref.notification_enabled === false) continue;
      const zone = tz.get(userId) ?? "UTC";
      const windowDate = reminderWindowDate(now, zone, pref?.notification_time ?? "19:00:00");
      if (windowDate === null) continue;
      inWindow.push({ userId, zone, windowDate });
    }
    result.checked += inWindow.length;
    if (inWindow.length === 0) continue;

    // people already told for this window are not looked at again (so a long list does not start over from the top every run)
    const { data: claimed, error: cErr } = await supabase
      .from("due_card_notification_log")
      .select("user_id, sent_date")
      .in("user_id", inWindow.map((c) => c.userId))
      .in("sent_date", [...new Set(inWindow.map((c) => c.windowDate))]);
    if (cErr) throw cErr;
    const told = new Set(((claimed ?? []) as { user_id: string; sent_date: string }[]).map((r) => `${r.user_id}|${r.sent_date}`));
    const todo = inWindow.filter((c) => !told.has(`${c.userId}|${c.windowDate}`));

    let next = 0;
    const worker = async () => {
      for (;;) {
        const i = next++;
        if (i >= todo.length) return;
        if (clock() >= deadline) {
          result.deferred += todo.length - i;
          next = todo.length;
          return;
        }
        const c = todo[i];
        try {
          if ((await notifyDueCards(supabase, c.userId, c.zone, now, deps, c.windowDate)) === "sent") result.sent++;
        } catch (err) {
          result.failed++;
          console.error("[due-cards] failed for one person:", err instanceof Error ? err.message : err);
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, worker));
    if (result.deferred > 0) {
      result.deferred += ids.length - (from + GROUP_SIZE > ids.length ? ids.length : from + GROUP_SIZE);
      break;
    }
  }
  return result;
}
