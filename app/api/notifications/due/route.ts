import { NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/service-role";
import { dispatchDueCardNotifications } from "@/lib/notifications/due-card-notification";
import { requireCronSecret } from "@/lib/notifications/route-secret";

/**
 * The "cards are due" timer's door (the database timer in 20261202000200_due_card_timer.sql POSTs here every 15 minutes). Not a session
 * route: the shared secret (CRON_SECRET) is checked FIRST, before anything is read. Who is told, and when, is decided in
 * dispatchDueCardNotifications (reminder on, reminder time, something due, once a day). The answer carries counts only, never names or errors.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  const refusal = requireCronSecret(request);
  if (refusal) return refusal;
  try {
    const result = await dispatchDueCardNotifications(createServiceRoleClient(), new Date());
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error("[notifications] due-card run failed:", err instanceof Error ? err.message : err);
    return NextResponse.json({ ok: false, reason: "failed" }, { status: 500 });
  }
}
