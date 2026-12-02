import type { SupabaseClient } from "@supabase/supabase-js";
import { checkPushSubscription, isAllowedPushEndpoint, MAX_SUBSCRIPTIONS_PER_PERSON } from "./push-endpoint";
import { getVapidConfig } from "./vapid";

export type NotificationState = {
  /** False when the push keys are not set up on this deployment: the screen says so and offers nothing. */
  configured: boolean;
  /** The public key the browser needs to subscribe (null when not configured). */
  publicKey: string | null;
  /** How many of THIS person's devices have notifications on. */
  deviceCount: number;
};
export type SubscriptionResult = { ok: true } | { ok: false; message: string };

const GENERIC = "Couldn't change notifications. Try again.";
const DEVICE_LIMIT = `Notifications are already on for ${MAX_SUBSCRIPTIONS_PER_PERSON} devices. Turn one off first.`;
/** The database's own limit (trigger push_subscriptions_device_limit, third migration) refuses the 11th device with this sqlstate. */
const DEVICE_LIMIT_CODE = "53400";

/** The caller's own notification state. Every query is filtered by the caller. */
export async function getNotificationStateCore(supabase: SupabaseClient, userId: string): Promise<NotificationState> {
  const vapid = getVapidConfig();
  const { count, error } = await supabase.from("push_subscriptions").select("id", { count: "exact", head: true }).eq("user_id", userId);
  if (error) throw error;
  return { configured: vapid !== null, publicKey: vapid?.publicKey ?? null, deviceCount: count ?? 0 };
}

/**
 * Turns notifications on for one device of the caller. Only a checked, size-limited subscription is stored; the row is always the caller's
 * (user_id set here, never taken from the input). The same device again just refreshes its keys. An address that already belongs to someone
 * else's row is refused (row security also stops it) and never touched. A person can have a few devices, not an unlimited number.
 */
export async function saveSubscriptionCore(supabase: SupabaseClient, userId: string, input: unknown): Promise<SubscriptionResult> {
  if (getVapidConfig() === null) return { ok: false, message: "Notifications aren't set up on this app yet." };
  const checked = checkPushSubscription(input);
  if (!checked.ok) return checked;
  const { endpoint, p256dh, auth } = checked.subscription;

  const { data: mine, error: readError } = await supabase.from("push_subscriptions").select("endpoint").eq("user_id", userId);
  if (readError) return { ok: false, message: GENERIC };
  const rows = (mine ?? []) as { endpoint: string }[];
  if (rows.some((r) => r.endpoint === endpoint)) {
    const { error } = await supabase.from("push_subscriptions").update({ p256dh, auth_key: auth }).eq("user_id", userId).eq("endpoint", endpoint);
    return error ? { ok: false, message: GENERIC } : { ok: true };
  }
  // A quick answer for the common case. The database enforces the same limit when two saves arrive at once (see below).
  if (rows.length >= MAX_SUBSCRIPTIONS_PER_PERSON) return { ok: false, message: DEVICE_LIMIT };

  const { error } = await supabase.from("push_subscriptions").insert({ user_id: userId, endpoint, p256dh, auth_key: auth });
  if (error) {
    const code = (error as { code?: string }).code;
    if (code === DEVICE_LIMIT_CODE) return { ok: false, message: DEVICE_LIMIT };
    if (code === "23505" || code === "42501") return { ok: false, message: "This device is already receiving another account's notifications. Turn them off there first." };
    return { ok: false, message: GENERIC };
  }
  return { ok: true };
}

/** Turns notifications off for one device of the caller: only the caller's own row with that address is deleted. */
export async function removeSubscriptionCore(supabase: SupabaseClient, userId: string, endpoint: unknown): Promise<SubscriptionResult> {
  if (!isAllowedPushEndpoint(endpoint)) return { ok: false, message: "That isn't a valid notification address." };
  const { error } = await supabase.from("push_subscriptions").delete().eq("user_id", userId).eq("endpoint", endpoint as string);
  return error ? { ok: false, message: GENERIC } : { ok: true };
}
