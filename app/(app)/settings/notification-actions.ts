"use server";

import { requireUser } from "@/lib/supabase/auth";
import { getNotificationStateCore, removeSubscriptionCore, saveSubscriptionCore, type NotificationState, type SubscriptionResult } from "@/lib/notifications/subscriptions";

/** Whether notifications are set up, and how many of the caller's devices have them on. */
export async function getNotificationState(): Promise<NotificationState> {
  const { supabase, userId } = await requireUser();
  return getNotificationStateCore(supabase, userId);
}

/** Turns notifications on for the device that sent this subscription. The session is checked first; the input is checked and size-limited before anything is stored. */
export async function savePushSubscription(input: unknown): Promise<SubscriptionResult> {
  const { supabase, userId } = await requireUser();
  return saveSubscriptionCore(supabase, userId, input);
}

/** Turns notifications off for one device (its address). Only the caller's own row can be removed. */
export async function removePushSubscription(endpoint: unknown): Promise<SubscriptionResult> {
  const { supabase, userId } = await requireUser();
  return removeSubscriptionCore(supabase, userId, endpoint);
}
