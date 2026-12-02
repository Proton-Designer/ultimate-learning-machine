import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { localClockHHMM, localDateString } from "@/lib/date-utils";
import { countDueCards } from "@/lib/self-mastery/session/build-session";
import { sendPushToUser, type SendPushDeps } from "./send-push";

/** The "cards are due" message goes out at the person's reminder time (user_settings.notification_time) or in the hours after it. */
export const DUE_WINDOW_MINUTES = 180;
const PAGE = 1000;
const MAX_PAGES = 10;

export type DueNotifyOutcome = "sent" | "quiet" | "already_sent" | "not_delivered";

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "23505";
}

/**
 * One person's "cards are due" push. Quiet (nothing sent, nothing recorded) when no card is due. At most one a day: the claim row
 * (due_card_notification_log, unique on user_id + the person's LOCAL date) is written after the count shows something is due and BEFORE
 * sending, so two runs at once cannot both send; if nothing was delivered the claim is released so a later run can try again. The message
 * has a number and a link to the review page, no book text. Cards of hidden books and paused cards are not counted (countDueCards).
 */
export async function notifyDueCards(supabase: SupabaseClient, userId: string, timezone: string, now: Date, deps: SendPushDeps = {}): Promise<DueNotifyOutcome> {
  const due = await countDueCards(supabase as Parameters<typeof countDueCards>[0], userId, now);
  if (due === 0) return "quiet";

  const sentDate = localDateString(now, timezone);
  const { error: claimError } = await supabase.from("due_card_notification_log").insert({ user_id: userId, sent_date: sentDate });
  if (claimError) {
    if (isUniqueViolation(claimError)) return "already_sent";
    throw claimError;
  }

  let delivered = 0;
  try {
    const body = due === 1 ? "1 card is ready to review." : `${due} cards are ready to review.`;
    const result = await sendPushToUser(supabase, userId, { title: "Cards are due", body, url: "/review" }, deps);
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

/** True inside [reminder time, reminder time + DUE_WINDOW_MINUTES) on the person's clock. */
export function isInReminderWindow(now: Date, timezone: string, notificationTime: string): boolean {
  const at = minutesOf(notificationTime);
  const clock = minutesOf(localClockHHMM(now, timezone));
  if (at === null || clock === null) return false;
  const since = (clock - at + 1440) % 1440;
  return since < DUE_WINDOW_MINUTES;
}

export interface DispatchResult {
  checked: number;
  sent: number;
  failed: number;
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

/**
 * The timer's run (service-role client): every person with at least one device, who has not turned reminders off and whose reminder
 * time has come, gets their own notifyDueCards. One person's failure never stops the others. Nothing is sent when the keys are not set up.
 */
export async function dispatchDueCardNotifications(supabase: SupabaseClient, now: Date, deps: SendPushDeps = {}): Promise<DispatchResult> {
  const result: DispatchResult = { checked: 0, sent: 0, failed: 0 };
  const users = new Set<string>();
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await supabase.from("push_subscriptions").select("user_id").order("user_id", { ascending: true }).range(page * PAGE, page * PAGE + PAGE - 1);
    if (error) throw error;
    const rows = (data ?? []) as { user_id: string }[];
    for (const r of rows) users.add(r.user_id);
    if (rows.length < PAGE) break;
  }
  const ids = [...users];
  if (ids.length === 0) return result;

  const [{ data: profiles, error: pErr }, { data: settings, error: sErr }] = await Promise.all([
    supabase.from("profiles").select("user_id, timezone").in("user_id", ids),
    supabase.from("user_settings").select("user_id, notification_enabled, notification_time").in("user_id", ids),
  ]);
  if (pErr) throw pErr;
  if (sErr) throw sErr;
  const tz = new Map(((profiles ?? []) as { user_id: string; timezone: string | null }[]).map((p) => [p.user_id, validZone(p.timezone)]));
  const prefs = new Map(((settings ?? []) as { user_id: string; notification_enabled: boolean; notification_time: string }[]).map((s) => [s.user_id, s]));

  for (const userId of ids) {
    const pref = prefs.get(userId);
    if (pref && pref.notification_enabled === false) continue;
    const zone = tz.get(userId) ?? "UTC";
    if (!isInReminderWindow(now, zone, pref?.notification_time ?? "19:00:00")) continue;
    result.checked++;
    try {
      if ((await notifyDueCards(supabase, userId, zone, now, deps)) === "sent") result.sent++;
    } catch (err) {
      result.failed++;
      console.error("[due-cards] failed for one person:", err instanceof Error ? err.message : err);
    }
  }
  return result;
}
