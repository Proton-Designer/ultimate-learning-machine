/**
 * Video routes (database file 20261206000100): the rules for the stops of a recorded walk, and the files that go with it. Pure: used by the recorder,
 * the stop editor and the walk screens in the browser, and by the server actions that save a route.
 *
 * A stop is a place on the route at a time in the video (milliseconds from the start). Stops are in time order, at least MIN_GAP_MS apart, inside the
 * video. Files live in the person's own folder of the `walks` bucket: the video at `<user>/<key>.<ext>`, each stop's frame at `<user>/<key>/<ms>.jpg`
 * (named by its time, so a moved stop gets a new file and never shows an old frame from a cache).
 */

export const WALKS_BUCKET = "walks";

export const VIDEO_LIMITS = {
  /** a recording stops itself at this length */
  recordMs: 120_000,
  /** the longest video taken from the camera roll (the database allows 10 minutes) */
  uploadMs: 300_000,
  /** the bucket's limit for one file */
  bytes: 50 * 1024 * 1024,
  /** two stops closer than this are the same place */
  minGapMs: 1_500,
  maxStops: 60,
  /** a walk plays from the previous stop when it is at most this far back; otherwise it arrives from ARRIVE_MS before the stop */
  maxSegmentMs: 60_000,
  arriveMs: 2_500,
  /** recording quality */
  bitsPerSecond: 2_000_000,
  /** stop frames are scaled down to this width */
  frameWidth: 960,
} as const;

export type VideoType = "video/mp4" | "video/webm" | "video/quicktime";
const EXT: Record<VideoType, string> = { "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov" };

/** The video type the database takes for a file's mime type or name, or null. */
export function videoTypeOf(mime: string, name = ""): VideoType | null {
  const m = mime.toLowerCase().split(";")[0]!.trim();
  if (m === "video/mp4" || m === "video/webm" || m === "video/quicktime") return m;
  const ext = name.toLowerCase().split(".").pop();
  if (ext === "mp4" || ext === "m4v") return "video/mp4";
  if (ext === "webm") return "video/webm";
  if (ext === "mov") return "video/quicktime";
  return null;
}

/** What to ask MediaRecorder for, mp4 first (it seeks well and plays everywhere), then webm. Null when the browser can record neither. */
export function recorderFormat(isTypeSupported: (type: string) => boolean): { recorderType: string; type: VideoType } | null {
  for (const recorderType of ["video/mp4;codecs=avc1", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"]) {
    let ok = false;
    try {
      ok = isTypeSupported(recorderType);
    } catch {
      ok = false;
    }
    if (ok) return { recorderType, type: videoTypeOf(recorderType)! };
  }
  return null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isWalkKey = (key: unknown): key is string => typeof key === "string" && UUID.test(key);
export const videoPath = (userId: string, key: string, type: VideoType) => `${userId}/${key}.${EXT[type]}`;
export const framePath = (userId: string, key: string, atMs: number) => `${userId}/${key}/${Math.round(atMs)}.jpg`;
/** The key of a video route from its video path (`<user>/<key>.<ext>`), or null. */
export function keyOfVideoPath(userId: string, path: string): string | null {
  const m = /^([^/]+)\/([0-9a-f-]{36})\.(mp4|webm|mov)$/i.exec(path);
  return m && m[1] === userId && isWalkKey(m[2]) ? m[2]! : null;
}

export type StopProblem = "none" | "too_many" | "outside" | "too_close" | "not_whole";
const MESSAGES: Record<StopProblem, string> = {
  none: "Mark at least one stop.",
  too_many: `A walk holds at most ${VIDEO_LIMITS.maxStops} stops.`,
  outside: "A stop is outside the video.",
  too_close: "Two stops are less than 1.5 seconds apart. Move or remove one.",
  not_whole: "A stop time is not a whole number of milliseconds.",
};
export const stopMessage = (p: StopProblem) => MESSAGES[p];

/** Null when the stop times are fine for a video of this length: whole ms, in order or not, inside the video, far enough apart. */
export function checkStops(times: readonly number[], durationMs: number): StopProblem | null {
  if (times.length === 0) return "none";
  if (times.length > VIDEO_LIMITS.maxStops) return "too_many";
  if (times.some((t) => !Number.isInteger(t))) return "not_whole";
  if (times.some((t) => t < 0 || t > durationMs)) return "outside";
  const sorted = [...times].sort((a, b) => a - b);
  for (let i = 1; i < sorted.length; i++) if (sorted[i]! - sorted[i - 1]! < VIDEO_LIMITS.minGapMs) return "too_close";
  return null;
}

/** The index a stop at `atMs` would take among `times` (sorted), or -1 when it is too close to one of them or outside the video. */
export function slotFor(times: readonly number[], atMs: number, durationMs: number): number {
  const t = Math.round(atMs);
  if (t < 0 || t > durationMs) return -1;
  if (times.some((x) => Math.abs(x - t) < VIDEO_LIMITS.minGapMs)) return -1;
  return times.filter((x) => x < t).length;
}

/** The time of stop `i` moved by `byMs`, kept inside the video; null when that brings it too close to a neighbour. */
export function nudge(times: readonly number[], i: number, byMs: number, durationMs: number): number | null {
  const t = Math.min(durationMs, Math.max(0, Math.round(times[i]! + byMs)));
  if (t === times[i]) return null;
  const others = times.filter((_, k) => k !== i);
  return slotFor(others, t, durationMs) === -1 ? null : t;
}

/**
 * What to play to arrive at a stop. Walking on to a later stop that is not too far plays from where the walk was; anything else (the first stop, a
 * step back, a jump) arrives from a little before the stop.
 */
export function segmentTo(fromMs: number | null, toMs: number): { from: number; to: number } {
  if (fromMs != null && toMs > fromMs && toMs - fromMs <= VIDEO_LIMITS.maxSegmentMs) return { from: fromMs, to: toMs };
  return { from: Math.max(0, toMs - VIDEO_LIMITS.arriveMs), to: toMs };
}

/** "1:05" for 65 000 ms. */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

/** "Stop 1", "Stop 2", … for stops without a name yet. */
export const defaultStopName = (i: number) => `Stop ${i + 1}`;

/** The database's limits on a stop's name and a route's name (store.ts LIMITS, which is server-only). */
export const PLACE_NAME_MAX = 80;
export const ROUTE_NAME_MAX = 80;
