"use client";

import { useEffect } from "react";
import { pushMyActivity } from "@/app/(app)/library/shared/actions";

/** At most one send every 10 minutes from this browser; the server keeps its own gap too. */
export const PUSH_EVERY_MS = 10 * 60_000;
const keyOf = (userId: string) => `ulm:group-push:${userId}`;
let lastHere: { userId: string; at: number } | null = null;

/** True when the last send (a time in ms, as saved) is missing, unreadable, in the future or older than PUSH_EVERY_MS. */
export function isDue(last: string | null, now: number): boolean {
  const at = last === null ? NaN : Number(last);
  return !Number.isFinite(at) || at > now || now - at >= PUSH_EVERY_MS;
}

/** Records a send now and says whether one is due. Storage that refuses (private mode) falls back to memory. */
function claim(userId: string, now: number): boolean {
  try {
    if (!isDue(window.localStorage.getItem(keyOf(userId)), now)) return false;
    window.localStorage.setItem(keyOf(userId), String(now));
    return true;
  } catch {
    if (lastHere?.userId === userId && !isDue(String(lastHere.at), now)) return false;
    lastHere = { userId, at: now };
    return true;
  }
}

/**
 * When the person opens the app (or comes back to it), sends their own points and reading to the groups where they turned that on, so friends see
 * them without the person having to open the Friends page. Shows nothing and never gets in the way; someone in no group costs one small call.
 */
export function GroupActivityPush({ userId }: { userId: string }) {
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "hidden" || (typeof navigator !== "undefined" && navigator.onLine === false)) return;
      if (!claim(userId, Date.now())) return;
      void pushMyActivity().catch(() => {});
    };
    tick();
    document.addEventListener("visibilitychange", tick);
    return () => document.removeEventListener("visibilitychange", tick);
  }, [userId]);
  return null;
}
