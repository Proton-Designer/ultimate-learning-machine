/**
 * "1h 25m" / "23m" for an elapsed duration. Floors partial minutes.
 *
 * CLAMPED AT ZERO, here and not at each call site: a server-stamped start time can be slightly ahead of the browser's
 * own clock, which would make `now - startedAt` negative and render "-1m" for something that only just began. For a
 * negative input the `hours > 0` branch would also never fire, so clamping to 0 is the fix; "how early" is not a
 * number this UI needs to show.
 */
export function formatElapsedDuration(elapsedMs: number): string {
  const totalMinutes = Math.floor(Math.max(0, elapsedMs) / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
}

/**
 * "0:07" / "12:40" / "1:05:03": a running clock, to the second. Clamped at zero like formatElapsedDuration.
 */
export function formatClock(elapsedMs: number): string {
  const totalSeconds = Math.floor(Math.max(0, elapsedMs) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  const ss = String(seconds).padStart(2, "0");
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, "0")}:${ss}` : `${minutes}:${ss}`;
}

/**
 * Whole minutes elapsed since `startedAtIso`. Floors partial minutes, same convention as formatElapsedDuration.
 * Clamped at zero for the same reason: `startedAtIso` can be slightly ahead of the caller's own clock.
 */
export function elapsedMinutesSince(startedAtIso: string, now: Date): number {
  return Math.floor(Math.max(0, now.getTime() - new Date(startedAtIso).getTime()) / 60_000);
}
