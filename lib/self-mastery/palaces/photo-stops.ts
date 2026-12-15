/**
 * Photo stops (SQL draft docs/sql-drafts/e-photo-stops.sql): a place added to a route from a photo the person took or picked, so a route is never
 * limited to the places it started with. Pure: used by the route screens in the browser and by the server actions.
 *
 * A photo stop is a route place with still_path set and at_ms empty. Its file is a JPEG in the person's own folder of the `walks` bucket, at
 * `<user>/photos/<key>.jpg` (a folder of its own, so the video routes' frame clean-up never touches it). On a video route, photo stops keep their
 * place in the list; the video's own stops stay in time order around them.
 */

import { VIDEO_LIMITS } from "./video-stops";

export const PHOTO_LIMITS = {
  /** the longer side of a photo after it is scaled down in the browser */
  maxSide: 1280,
  /** JPEG quality of the scaled photo */
  quality: 0.8,
  /** the largest scaled photo the browser uploads (a 1280 px JPEG is far smaller) */
  bytes: 5 * 1024 * 1024,
  /** photos added in one go */
  perAdd: 20,
} as const;

/** The most places a route of this kind holds: a video route keeps its 60 stops, every other route 200 (the database's own limit). */
export const maxPlacesFor = (kind: string): number => (kind === "video" ? VIDEO_LIMITS.maxStops : 200);

/** True for the routes that take photo stops: the person's own typed routes, the Body and Car lists they copied, and video routes. Never a house. */
export const takesPhotos = (kind: string): boolean => kind === "own" || kind === "body" || kind === "car" || kind === "video";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isPhotoKey = (key: unknown): key is string => typeof key === "string" && UUID.test(key);
export const photoPath = (userId: string, key: string) => `${userId}/photos/${key}.jpg`;
/** The key of a photo stop's file from its path (`<user>/photos/<key>.jpg`), or null when it is not one of this person's photo files. */
export function photoKeyOf(userId: string, path: string | null | undefined): string | null {
  if (typeof path !== "string") return null;
  const m = /^([^/]+)\/photos\/([0-9a-f-]{36})\.jpg$/i.exec(path);
  return m && m[1] === userId && isPhotoKey(m[2]) ? m[2]! : null;
}
/** True when a place is a photo stop: a frame with no time in a video. */
export const isPhotoStop = (place: { atMs?: number | null; stillPath?: string | null }) => place.atMs == null && typeof place.stillPath === "string" && place.stillPath.length > 0;

/** The size to draw a w×h image at so its longer side is at most `max`; never larger than it is. Whole pixels, at least 1. */
export function fitWithin(width: number, height: number, max: number = PHOTO_LIMITS.maxSide): { width: number; height: number } {
  if (!(width > 0) || !(height > 0)) return { width: max, height: max };
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Names for `count` new stops: "Stop N" from the first number after the route's length, skipping any name the route already has. */
export function newStopNames(existing: readonly string[], count: number): string[] {
  const taken = new Set(existing.map((n) => n.trim().toLowerCase()));
  const out: string[] = [];
  for (let n = existing.length + 1; out.length < count; n++) {
    const name = `Stop ${n}`;
    if (!taken.has(name.toLowerCase())) out.push(name);
  }
  return out;
}

/**
 * Where new places go, as an index into the route's saved places, from the place they follow (null: at the start). An id that is not on the route
 * puts them at the end.
 */
export function insertIndex(placeIds: readonly string[], afterPlaceId: string | null): number {
  if (afterPlaceId === null) return 0;
  const at = placeIds.indexOf(afterPlaceId);
  return at === -1 ? placeIds.length : at + 1;
}

/** The nearest saved place (one with an id) before list index `index`, or null when there is none: the place new stops at `index` follow. */
export function anchorBefore(rows: readonly { id?: string }[], index: number): string | null {
  for (let i = Math.min(index, rows.length) - 1; i >= 0; i--) if (rows[i]!.id) return rows[i]!.id!;
  return null;
}

/**
 * A video route's list in the order it is saved: photo stops keep their slots, the video's stops fill the other slots in time order. Pure; returns
 * a new array.
 */
export function videoRouteOrder<T extends { atMs: number | null }>(stops: readonly T[]): T[] {
  const timed = stops.filter((s) => s.atMs !== null).sort((a, b) => a.atMs! - b.atMs!);
  let k = 0;
  return stops.map((s) => (s.atMs === null ? s : timed[k++]!));
}
