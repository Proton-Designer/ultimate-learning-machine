import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import { isTableMissing } from "@/lib/self-mastery/own-context/store";
import { cutWhole, storable } from "@/lib/self-mastery/storable-text";
import { loadBookRanking } from "@/lib/self-mastery/ranking/store";
import { isDue, nextRung, type Rung } from "./ladder";
import { coreFirst, type Tier } from "@/lib/self-mastery/ranking/rules";
import { CURRENT_HOUSE, placeNames } from "./house";
import { VIDEO_LIMITS, WALKS_BUCKET, checkStops, framePath, isWalkKey, keyOfVideoPath, videoPath, type VideoType } from "./video-stops";
import { PHOTO_LIMITS, insertIndex, isPhotoKey, isPhotoStop, maxPlacesFor, newStopNames, photoKeyOf, photoPath, takesPhotos, videoRouteOrder } from "./photo-stops";

type TypedClient = SupabaseClient<Database>;

/**
 * Memory palaces (database file 20261205000100): a person's routes of places and the palaces that put one item on each place. Every call asks for the
 * person's own rows; the database holds the same rule, and that a palace's route, a spot's place and lesson are the same person's.
 */

/** The database's own limits (check constraints), so text is cut here and not refused there. */
export const LIMITS = { places: 200, placeName: 80, placeNote: 300, routeName: 80, title: 120, item: 200, detail: 1000, image: 600 } as const;

export type RouteKind = "own" | "body" | "car" | "house" | "video";
export interface Place {
  id: string;
  position: number;
  name: string;
  note: string;
  /** Video routes: where the place is in the video, and the path of its frame in the walks bucket. A photo stop (any route but a house) has stillPath and no atMs. */
  atMs?: number | null;
  stillPath?: string | null;
}
/** A video route's recording, in the person's own folder of the walks bucket. */
export interface RouteVideo {
  path: string;
  type: VideoType;
  ms: number;
}
export interface Route {
  id: string;
  name: string;
  kind: RouteKind;
  sceneVersion: number | null;
  learnedAt: string | null;
  /** Video routes only. */
  video?: RouteVideo | null;
  places: Place[];
}
export interface ListedRoute {
  id: string;
  name: string;
  kind: RouteKind;
  placeCount: number;
  /** When the person passed the house tour (house routes only); null until then. */
  learnedAt: string | null;
}
export type PalaceSource = "book" | "own";
export interface Spot {
  id: string;
  placeId: string | null;
  lessonId: string | null;
  item: string;
  detail: string;
  image: string;
  imageBy: "ai" | "me" | null;
}
export interface Palace {
  id: string;
  routeId: string;
  title: string;
  source: PalaceSource;
  bookId: string | null;
  keep: boolean;
  ladderStep: number;
  dueAt: string | null;
  lastWalkAt: string | null;
}
/** A palace with its route and its spots: placed spots in the route's order, then the spots waiting for a place. */
export interface PalaceDetail extends Palace {
  route: Route;
  placed: { place: Place; spot: Spot | null }[];
  unplaced: Spot[];
}
export interface ListedPalace extends Palace {
  routeName: string;
  spotCount: number;
}
export interface NewItem {
  item: string;
  detail?: string;
  lessonId?: string | null;
}

/** Text as the database takes it: no NUL or half character, spaces at the ends gone, at most `max` long. */
export const fitText = (text: string, max: number): string => cutWhole(storable(text).trim(), max).trim();

/** Puts items on places in order, one per place. Items past the last place wait without a place. Pure. */
export function placeItems<T>(placeIds: readonly string[], items: readonly T[]): { placeId: string | null; item: T }[] {
  return items.map((item, i) => ({ placeId: i < placeIds.length ? placeIds[i]! : null, item }));
}

const toPlace = (r: { id: string; position: number; name: string; note: string; at_ms?: number | null; still_path?: string | null }): Place => ({
  id: r.id,
  position: r.position,
  name: r.name,
  note: r.note,
  atMs: r.at_ms ?? null,
  stillPath: r.still_path ?? null,
});
const toSpot = (r: Database["public"]["Tables"]["palace_spots"]["Row"]): Spot => ({
  id: r.id,
  placeId: r.place_id,
  lessonId: r.lesson_id,
  item: r.item,
  detail: r.detail,
  image: r.image,
  imageBy: r.image_by === "ai" || r.image_by === "me" ? r.image_by : null,
});
const toPalace = (r: Database["public"]["Tables"]["palaces"]["Row"]): Palace => ({
  id: r.id,
  routeId: r.route_id,
  title: r.title,
  source: r.source === "book" ? "book" : "own",
  bookId: r.book_id,
  keep: r.keep,
  ladderStep: r.ladder_step,
  dueAt: r.due_at,
  lastWalkAt: r.last_walk_at,
});

// ---------- routes

export async function listRoutes(client: TypedClient, userId: string): Promise<{ available: boolean; routes: ListedRoute[] }> {
  const { data, error } = await client.from("routes").select("id, name, kind, learned_at, created_at").eq("user_id", userId).order("created_at", { ascending: true }).order("id", { ascending: true });
  if (isTableMissing(error)) return { available: false, routes: [] };
  if (error) throw error;
  const counts = new Map<string, number>();
  const ids = (data ?? []).map((r) => r.id);
  if (ids.length > 0) {
    const places = await client.from("route_places").select("route_id").eq("user_id", userId).in("route_id", ids);
    if (places.error) throw places.error;
    for (const p of places.data ?? []) counts.set(p.route_id, (counts.get(p.route_id) ?? 0) + 1);
  }
  return { available: true, routes: (data ?? []).map((r) => ({ id: r.id, name: r.name, kind: r.kind as RouteKind, placeCount: counts.get(r.id) ?? 0, learnedAt: r.learned_at ?? null })) };
}

export async function loadRoute(client: TypedClient, userId: string, routeId: string): Promise<Route | null> {
  const { data, error } = await client.from("routes").select("id, name, kind, scene_version, learned_at, video_path, video_type, video_ms").eq("user_id", userId).eq("id", routeId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const places = await client.from("route_places").select("id, position, name, note, at_ms, still_path").eq("user_id", userId).eq("route_id", routeId).order("position", { ascending: true });
  if (places.error) throw places.error;
  const video = data.kind === "video" && data.video_path && data.video_type && data.video_ms ? { path: data.video_path, type: data.video_type as VideoType, ms: data.video_ms } : null;
  return { id: data.id, name: data.name, kind: data.kind as RouteKind, sceneVersion: data.scene_version, learnedAt: data.learned_at, video, places: (places.data ?? []).map(toPlace) };
}

/** A new route with its places in the order given (empty names are left out). If the places can't be saved, the route is removed again. */
export async function createRoute(
  client: TypedClient,
  userId: string,
  route: { name: string; kind?: RouteKind; sceneVersion?: number; places: readonly string[] },
): Promise<string> {
  const name = fitText(route.name, LIMITS.routeName);
  const places = route.places.map((p) => fitText(p, LIMITS.placeName)).filter((p) => p.length > 0);
  if (!name) throw new Error("a route needs a name");
  if (places.length > LIMITS.places) throw new Error(`a route holds at most ${LIMITS.places} places`);
  const row: Database["public"]["Tables"]["routes"]["Insert"] = {
    user_id: userId,
    name,
    kind: route.kind ?? "own",
    ...(route.sceneVersion != null ? { scene_version: route.sceneVersion } : {}),
  };
  const made = await client.from("routes").insert(row).select("id").single();
  if (made.error) throw made.error;
  if (places.length > 0) {
    const { error } = await client.from("route_places").insert(places.map((p, i) => ({ user_id: userId, route_id: made.data.id, position: i + 1, name: p })));
    if (error) {
      await client.from("routes").delete().eq("user_id", userId).eq("id", made.data.id);
      throw error;
    }
  }
  return made.data.id;
}

/** Thrown when something tries to change a house route: the house is the same for everyone and is never edited. */
export const HOUSE_LOCKED = "a house route can't be changed";

/** Thrown when the text-route editor tries to change a video route's places: those are saved with saveVideoStops, each with its time and frame. */
export const VIDEO_ROUTE = "a video route's places are its stops";

/** Throws HOUSE_LOCKED when the route is the person's house route (and VIDEO_ROUTE for a video route, unless `video` is allowed). */
async function refuseHouse(client: TypedClient, userId: string, routeId: string, video: "allow" | "refuse" = "allow"): Promise<void> {
  const { data, error } = await client.from("routes").select("kind").eq("user_id", userId).eq("id", routeId).maybeSingle();
  if (error) throw error;
  if (data?.kind === "house") throw new Error(HOUSE_LOCKED);
  if (data?.kind === "video" && video === "refuse") throw new Error(VIDEO_ROUTE);
}

/**
 * Saves a route's places as given, in this order: kept places (with id) are renamed and moved, new ones (no id) added, the rest removed. A removed
 * place's item stays in its palace, waiting for a new place. Positions are checked only at the end, so a whole new order saves in one go.
 */
export async function saveRoutePlaces(client: TypedClient, userId: string, routeId: string, places: readonly { id?: string; name: string; note?: string }[]): Promise<void> {
  const rows = places
    .map((p) => ({ id: p.id, name: fitText(p.name, LIMITS.placeName), note: fitText(p.note ?? "", LIMITS.placeNote) }))
    .filter((p) => p.name.length > 0)
    .map((p, i) => ({ ...p, position: i + 1 }));
  if (rows.length > LIMITS.places) throw new Error(`a route holds at most ${LIMITS.places} places`);
  await refuseHouse(client, userId, routeId, "refuse");
  const current = await client.from("route_places").select("id, still_path").eq("user_id", userId).eq("route_id", routeId);
  if (current.error) throw current.error;
  const keep = new Set(rows.flatMap((r) => (r.id ? [r.id] : [])));
  const goneRows = (current.data ?? []).filter((r) => !keep.has(r.id));
  const gone = goneRows.map((r) => r.id);
  if (gone.length > 0) {
    const { error } = await client.from("route_places").delete().eq("user_id", userId).eq("route_id", routeId).in("id", gone);
    if (error) throw error;
    await removePhotoFiles(client, userId, goneRows.map((r) => r.still_path ?? null));
  }
  const kept = rows.filter((r) => r.id).map((r) => ({ id: r.id!, user_id: userId, route_id: routeId, position: r.position, name: r.name, note: r.note }));
  if (kept.length > 0) {
    const { error } = await client.from("route_places").upsert(kept, { onConflict: "id" });
    if (error) throw error;
  }
  const added = rows.filter((r) => !r.id).map((r) => ({ user_id: userId, route_id: routeId, position: r.position, name: r.name, note: r.note }));
  if (added.length > 0) {
    const { error } = await client.from("route_places").insert(added);
    if (error) throw error;
  }
}

/** Renames one of the person's routes. False when there is no such route of theirs. */
export async function renameRoute(client: TypedClient, userId: string, routeId: string, name: string): Promise<boolean> {
  const fitted = fitText(name, LIMITS.routeName);
  if (!fitted) throw new Error("a route needs a name");
  await refuseHouse(client, userId, routeId);
  const { data, error } = await client.from("routes").update({ name: fitted }).eq("user_id", userId).eq("id", routeId).select("id");
  if (error) throw error;
  return (data ?? []).length > 0;
}

/**
 * Removes a route. The database refuses while a palace still uses it (code 23503): move or remove those palaces first. A video route's files (the video
 * and its frames) are removed after the row; a file that can't be removed is left, never the other way round.
 */
export async function deleteRoute(client: TypedClient, userId: string, routeId: string): Promise<void> {
  const route = await loadRoute(client, userId, routeId);
  const { error } = await client.from("routes").delete().eq("user_id", userId).eq("id", routeId);
  if (error) throw error;
  if (route?.video) await removeWalkFiles(client, userId, route.video.path);
  if (route) await removePhotoFiles(client, userId, route.places.map((p) => p.stillPath ?? null));
}

// ---------- video routes

/** Removes a video and every frame in its folder (the person's own). Best effort: a failure leaves files, never breaks the caller. */
export async function removeWalkFiles(client: TypedClient, userId: string, path: string, keepFrames: readonly string[] = []): Promise<void> {
  try {
    const key = keyOfVideoPath(userId, path);
    if (!key) return;
    const bucket = client.storage.from(WALKS_BUCKET);
    const { data } = await bucket.list(`${userId}/${key}`, { limit: 1000 });
    const keep = new Set(keepFrames);
    const frames = (data ?? []).map((f) => `${userId}/${key}/${f.name}`).filter((p) => !keep.has(p));
    await bucket.remove(keepFrames.length > 0 ? frames : [path, ...frames]);
  } catch {
    // files nobody points at any more; harmless
  }
}

/** True when every path is a file in the person's walks folder. */
async function filesThere(client: TypedClient, userId: string, key: string, video: string, frames: readonly string[]): Promise<boolean> {
  const bucket = client.storage.from(WALKS_BUCKET);
  const top = await bucket.list(userId, { search: key, limit: 100 });
  if (top.error) throw top.error;
  if (!(top.data ?? []).some((f) => `${userId}/${f.name}` === video)) return false;
  if (frames.length === 0) return true;
  const inside = await bucket.list(`${userId}/${key}`, { limit: 1000 });
  if (inside.error) throw inside.error;
  const have = new Set((inside.data ?? []).map((f) => `${userId}/${key}/${f.name}`));
  return frames.every((p) => have.has(p));
}

export interface NewStop {
  name: string;
  atMs: number;
}
/** Thrown by the video route functions with a reason the screen can put in words. */
export class VideoRouteError extends Error {
  constructor(readonly reason: "stops" | "files" | "not_found" | "not_video", message: string) {
    super(message);
  }
}

/**
 * A new video route from a walk the browser has already uploaded: the video at videoPath(user, key, type) and each stop's frame at framePath(user,
 * key, atMs). Stops are saved in time order. The route is written only when every file is there; if its stops can't be saved, it is removed again.
 */
export async function createVideoRoute(
  client: TypedClient,
  userId: string,
  walk: { name: string; key: string; type: VideoType; durationMs: number; stops: readonly NewStop[] },
): Promise<string> {
  const name = fitText(walk.name, LIMITS.routeName);
  if (!name) throw new VideoRouteError("stops", "Give the route a name.");
  if (!isWalkKey(walk.key)) throw new VideoRouteError("files", "That recording couldn't be found.");
  const durationMs = Math.round(walk.durationMs);
  const stops = [...walk.stops].map((s) => ({ name: fitText(s.name, LIMITS.placeName), atMs: Math.round(s.atMs) })).sort((a, b) => a.atMs - b.atMs);
  const problem = checkStops(stops.map((s) => s.atMs), durationMs);
  if (problem) throw new VideoRouteError("stops", problem);
  if (stops.some((s) => !s.name)) throw new VideoRouteError("stops", "Give every stop a name.");
  const video = videoPath(userId, walk.key, walk.type);
  const frames = stops.map((s) => framePath(userId, walk.key, s.atMs));
  if (!(await filesThere(client, userId, walk.key, video, frames))) throw new VideoRouteError("files", "The video or a stop's frame didn't finish uploading.");
  const made = await client.from("routes").insert({ user_id: userId, name, kind: "video", video_path: video, video_type: walk.type, video_ms: durationMs }).select("id").single();
  if (made.error) throw made.error;
  const { error } = await client
    .from("route_places")
    .insert(stops.map((s, i) => ({ user_id: userId, route_id: made.data.id, position: i + 1, name: s.name, at_ms: s.atMs, still_path: frames[i]! })));
  if (error) {
    await client.from("routes").delete().eq("user_id", userId).eq("id", made.data.id);
    throw error;
  }
  return made.data.id;
}

/**
 * Saves a video route's stops as given: kept stops (with id) are renamed and moved, new ones added, the rest removed. The video's own stops are in time
 * order; photo stops (atMs null, already on this route) keep their slot in the list. Every frame must already be uploaded. A removed stop's item stays
 * in its palace, waiting for a new place, as on any route. Frames and photos nobody uses any more are removed.
 */
export async function saveVideoStops(
  client: TypedClient,
  userId: string,
  routeId: string,
  input: readonly { id?: string; name: string; atMs: number | null }[],
): Promise<void> {
  const route = await loadRoute(client, userId, routeId);
  if (!route) throw new VideoRouteError("not_found", "This route isn't there any more.");
  if (!route.video) throw new VideoRouteError("not_video", "This route has no video.");
  const key = keyOfVideoPath(userId, route.video.path);
  if (!key) throw new VideoRouteError("files", "This route's video can't be found.");
  const photos = new Map(route.places.filter(isPhotoStop).map((p) => [p.id, p.stillPath!] as const));
  const items = input.map((s) => ({ id: s.id, name: fitText(s.name, LIMITS.placeName), atMs: s.atMs == null ? null : Math.round(s.atMs) }));
  if (items.some((s) => s.atMs === null && !(s.id && photos.has(s.id)))) throw new VideoRouteError("stops", "A photo stop isn't on this route any more. Reload the page.");
  if (items.length > VIDEO_LIMITS.maxStops) throw new VideoRouteError("stops", "too_many");
  const stops = videoRouteOrder(items);
  const timed = stops.flatMap((s) => (s.atMs === null ? [] : [s.atMs]));
  if (timed.length > 0 || stops.length === 0) {
    const problem = checkStops(timed, route.video.ms);
    if (problem) throw new VideoRouteError("stops", problem);
  }
  if (stops.some((s) => !s.name)) throw new VideoRouteError("stops", "Give every stop a name.");
  const frames = timed.map((t) => framePath(userId, key, t));
  if (!(await filesThere(client, userId, key, route.video.path, frames))) throw new VideoRouteError("files", "A stop's frame didn't finish uploading.");
  const known = new Set(route.places.map((p) => p.id));
  const keep = new Set(stops.flatMap((s) => (s.id && known.has(s.id) ? [s.id] : [])));
  const goneRows = route.places.filter((p) => !keep.has(p.id));
  const gone = goneRows.map((p) => p.id);
  if (gone.length > 0) {
    const { error } = await client.from("route_places").delete().eq("user_id", userId).eq("route_id", routeId).in("id", gone);
    if (error) throw error;
  }
  const rows = stops.map((s, i) => ({
    id: s.id && keep.has(s.id) ? s.id : undefined,
    user_id: userId,
    route_id: routeId,
    position: i + 1,
    name: s.name,
    at_ms: s.atMs,
    still_path: s.atMs === null ? photos.get(s.id!)! : framePath(userId, key, s.atMs),
  }));
  const kept = rows.filter((r) => r.id).map((r) => ({ ...r, id: r.id! }));
  if (kept.length > 0) {
    const { error } = await client.from("route_places").upsert(kept, { onConflict: "id" });
    if (error) throw error;
  }
  const added = rows.filter((r) => !r.id).map(({ id: _id, ...r }) => r);
  if (added.length > 0) {
    const { error } = await client.from("route_places").insert(added);
    if (error) throw error;
  }
  // with no video stop left, keep every frame (removeWalkFiles with nothing to keep would take the video too)
  if (frames.length > 0) await removeWalkFiles(client, userId, route.video.path, frames);
  await removePhotoFiles(client, userId, goneRows.map((p) => p.stillPath ?? null));
}

// ---------- photo stops

/** Removes photo-stop files (only paths in the person's own photos folder). Best effort: a failure leaves files, never breaks the caller. */
export async function removePhotoFiles(client: TypedClient, userId: string, paths: readonly (string | null)[]): Promise<void> {
  const own = [...new Set(paths.filter((p): p is string => photoKeyOf(userId, p) !== null))];
  if (own.length === 0) return;
  try {
    await client.storage.from(WALKS_BUCKET).remove(own);
  } catch {
    // files nobody points at any more; harmless
  }
}

/** Thrown by addPhotoStops with a reason the screen can put in words. */
export class PhotoStopError extends Error {
  constructor(readonly reason: "invalid" | "duplicate" | "not_found" | "locked" | "too_many" | "files", message: string) {
    super(message);
  }
}

/** True when every key's photo is a file in the person's photos folder. */
async function photosThere(client: TypedClient, userId: string, keys: readonly string[]): Promise<boolean> {
  const bucket = client.storage.from(WALKS_BUCKET);
  const found = await Promise.all(
    keys.map(async (key) => {
      const { data, error } = await bucket.list(`${userId}/photos`, { search: key, limit: 10 });
      if (error) throw error;
      return (data ?? []).some((f) => f.name === `${key}.jpg`);
    }),
  );
  return found.every(Boolean);
}

export interface AddedPhotoStop {
  id: string;
  name: string;
  position: number;
  stillPath: string;
}

/**
 * New stops from photos the browser has already uploaded to `<user>/photos/<key>.jpg`, one per key in the order given, right after the place
 * `afterPlaceId` (null: at the start; an id not on the route: at the end). Places after them move down. Named "Stop N" (the next free numbers).
 * Refused on a house route, past the route's limit (60 on a video route, 200 on others), or when a photo didn't arrive. One write: the moved places and
 * the new ones in a single upsert, so positions never clash half way.
 */
export async function addPhotoStops(client: TypedClient, userId: string, routeId: string, afterPlaceId: string | null, keys: readonly string[]): Promise<AddedPhotoStop[]> {
  if (keys.length === 0 || keys.length > PHOTO_LIMITS.perAdd || !keys.every(isPhotoKey) || new Set(keys).size !== keys.length) {
    throw new PhotoStopError("invalid", "Those photos couldn't be read. Nothing was saved.");
  }
  const route = await loadRoute(client, userId, routeId);
  if (!route) throw new PhotoStopError("not_found", "This route isn't there any more.");
  if (!takesPhotos(route.kind)) throw new PhotoStopError("locked", "This route's places are fixed. Photo stops go on your own routes.");
  const max = maxPlacesFor(route.kind);
  if (route.places.length + keys.length > max) {
    const room = Math.max(0, max - route.places.length);
    throw new PhotoStopError("too_many", room === 0 ? `This route already has ${max} places, the most it holds.` : `This route has room for ${room} more ${room === 1 ? "place" : "places"}.`);
  }
  const paths = keys.map((k) => photoPath(userId, k));
  const used = new Set(route.places.map((p) => p.stillPath));
  if (paths.some((p) => used.has(p))) throw new PhotoStopError("duplicate", "That photo is already a stop on this route.");
  if (!(await photosThere(client, userId, keys))) throw new PhotoStopError("files", "A photo didn't finish uploading. Try again.");
  const at = insertIndex(
    route.places.map((p) => p.id),
    afterPlaceId,
  );
  const names = newStopNames(
    route.places.map((p) => p.name),
    keys.length,
  );
  const added = paths.map((path, i) => ({ id: crypto.randomUUID(), user_id: userId, route_id: routeId, position: at + i + 1, name: names[i]!, note: "", at_ms: null, still_path: path }));
  const moved = route.places.slice(at).map((p, i) => ({
    id: p.id,
    user_id: userId,
    route_id: routeId,
    position: at + keys.length + i + 1,
    name: p.name,
    note: p.note,
    at_ms: p.atMs ?? null,
    still_path: p.stillPath ?? null,
  }));
  const { error } = await client.from("route_places").upsert([...moved, ...added], { onConflict: "id" });
  if (error) throw error;
  return added.map((r) => ({ id: r.id, name: r.name, position: r.position, stillPath: r.still_path }));
}

/** Signed links (1 hour) for files in the person's walks folder, by path. A path that can't be signed is left out. */
export async function signWalkFiles(client: TypedClient, userId: string, paths: readonly (string | null)[]): Promise<Record<string, string>> {
  const own = [...new Set(paths.filter((p): p is string => typeof p === "string" && p.startsWith(`${userId}/`)))];
  if (own.length === 0) return {};
  const { data, error } = await client.storage.from(WALKS_BUCKET).createSignedUrls(own, 60 * 60);
  if (error) return {};
  const out: Record<string, string> = {};
  for (const d of data ?? []) if (d.path && d.signedUrl && !d.error) out[d.path] = d.signedUrl;
  return out;
}

// ---------- the ULM House

/**
 * The person's route on the current ULM House: made the first time (named "ULM House", its places exactly the house's places in walking order),
 * the existing one after that. At most one per house version per person; the database holds the same rule, so two at once still make one.
 */
export async function ensureHouseRoute(client: TypedClient, userId: string): Promise<string> {
  const find = async () => {
    const { data, error } = await client
      .from("routes")
      .select("id")
      .eq("user_id", userId)
      .eq("kind", "house")
      .eq("scene_version", CURRENT_HOUSE.version)
      .order("created_at", { ascending: true })
      .limit(1);
    if (error) throw error;
    return data?.[0]?.id ?? null;
  };
  const had = await find();
  if (had) return had;
  try {
    return await createRoute(client, userId, { name: CURRENT_HOUSE.name, kind: "house", sceneVersion: CURRENT_HOUSE.version, places: placeNames(CURRENT_HOUSE) });
  } catch (error) {
    // made at the same moment by another request: use that one
    if (typeof error === "object" && error !== null && (error as { code?: string }).code === "23505") {
      const other = await find();
      if (other) return other;
    }
    throw error;
  }
}

/** Marks the person's house route as learned (the tour passed). Keeps the first date. False when it is not their house route. */
export async function markHouseLearned(client: TypedClient, userId: string, routeId: string): Promise<boolean> {
  const { data, error } = await client.from("routes").select("id, kind, learned_at").eq("user_id", userId).eq("id", routeId).maybeSingle();
  if (error) throw error;
  if (!data || data.kind !== "house") return false;
  if (data.learned_at) return true;
  const done = await client.from("routes").update({ learned_at: new Date().toISOString() }).eq("user_id", userId).eq("id", routeId).eq("kind", "house").select("id");
  if (done.error) throw done.error;
  return (done.data ?? []).length > 0;
}

// ---------- palaces

/** The person's palaces, the first due first (never-walked ones last), with their route's name and how many items they hold. */
export async function listPalaces(client: TypedClient, userId: string): Promise<{ available: boolean; palaces: ListedPalace[] }> {
  const { data, error } = await client.from("palaces").select("*").eq("user_id", userId).order("due_at", { ascending: true, nullsFirst: false }).order("created_at", { ascending: false });
  if (isTableMissing(error)) return { available: false, palaces: [] };
  if (error) throw error;
  const rows = data ?? [];
  if (rows.length === 0) return { available: true, palaces: [] };
  const routeIds = [...new Set(rows.map((r) => r.route_id))];
  const routes = await client.from("routes").select("id, name").eq("user_id", userId).in("id", routeIds);
  if (routes.error) throw routes.error;
  const spots = await client.from("palace_spots").select("palace_id").eq("user_id", userId).in("palace_id", rows.map((r) => r.id));
  if (spots.error) throw spots.error;
  const routeName = new Map((routes.data ?? []).map((r) => [r.id, r.name]));
  const count = new Map<string, number>();
  for (const s of spots.data ?? []) count.set(s.palace_id, (count.get(s.palace_id) ?? 0) + 1);
  return { available: true, palaces: rows.map((r) => ({ ...toPalace(r), routeName: routeName.get(r.route_id) ?? "", spotCount: count.get(r.id) ?? 0 })) };
}

export async function loadPalace(client: TypedClient, userId: string, palaceId: string): Promise<PalaceDetail | null> {
  const { data, error } = await client.from("palaces").select("*").eq("user_id", userId).eq("id", palaceId).maybeSingle();
  if (error) throw error;
  if (!data) return null;
  const route = await loadRoute(client, userId, data.route_id);
  if (!route) return null;
  const spots = await client.from("palace_spots").select("*").eq("user_id", userId).eq("palace_id", palaceId).order("id", { ascending: true });
  if (spots.error) throw spots.error;
  const all = (spots.data ?? []).map(toSpot);
  const byPlace = new Map(all.flatMap((s) => (s.placeId ? [[s.placeId, s] as const] : [])));
  return {
    ...toPalace(data),
    route,
    placed: route.places.map((place) => ({ place, spot: byPlace.get(place.id) ?? null })),
    unplaced: all.filter((s) => !s.placeId || !route.places.some((p) => p.id === s.placeId)),
  };
}

/** Thrown when a palace is built on a house route the person has not learned yet (the tour). */
export const HOUSE_NOT_LEARNED = "learn the house first";

/**
 * A new palace on a route, its items put on the route's places in order (items past the last place wait without one). From a book, every item may
 * carry its lesson. If the items can't be saved, the palace is removed again.
 */
export async function createPalace(
  client: TypedClient,
  userId: string,
  palace: { routeId: string; title: string; source: PalaceSource; bookId?: string | null; keep?: boolean; items: readonly NewItem[] },
): Promise<string> {
  const title = fitText(palace.title, LIMITS.title);
  if (!title) throw new Error("a palace needs a title");
  if ((palace.source === "book") !== Boolean(palace.bookId)) throw new Error("a palace from a book names its book, and only then");
  const items = palace.items
    .map((it) => ({ item: fitText(it.item, LIMITS.item), detail: fitText(it.detail ?? "", LIMITS.detail), lessonId: it.lessonId ?? null }))
    .filter((it) => it.item.length > 0);
  if (items.length > LIMITS.places) throw new Error(`a palace holds at most ${LIMITS.places} items`);
  const route = await loadRoute(client, userId, palace.routeId);
  if (!route) throw new Error("no such route");
  if (route.kind === "house" && !route.learnedAt) throw new Error(HOUSE_NOT_LEARNED);

  const made = await client
    .from("palaces")
    .insert({ user_id: userId, route_id: route.id, title, source: palace.source, book_id: palace.source === "book" ? palace.bookId! : null, keep: palace.keep ?? false })
    .select("id")
    .single();
  if (made.error) throw made.error;
  if (items.length > 0) {
    const rows = placeItems(
      route.places.map((p) => p.id),
      items,
    ).map(({ placeId, item }) => ({ user_id: userId, palace_id: made.data.id, route_id: route.id, place_id: placeId, lesson_id: item.lessonId, item: item.item, detail: item.detail }));
    const { error } = await client.from("palace_spots").insert(rows);
    if (error) {
      await client.from("palaces").delete().eq("user_id", userId).eq("id", made.data.id);
      throw error;
    }
  }
  return made.data.id;
}

/** Removes a palace, its spots and its walks. Its route stays. */
export async function deletePalace(client: TypedClient, userId: string, palaceId: string): Promise<void> {
  const { error } = await client.from("palaces").delete().eq("user_id", userId).eq("id", palaceId);
  if (error) throw error;
}

// ---------- what goes into a palace

export interface BookIdea {
  lessonId: string;
  title: string;
  claim: string;
  tier: Tier | null;
}

/** The person's books that are ready and not in the bin, newest first: the ones a palace can be made from. */
export async function listReadyBooks(client: TypedClient, userId: string): Promise<{ id: string; title: string }[]> {
  const { data, error } = await client.from("books").select("id, title").eq("user_id", userId).eq("status", "ready").is("deleted_at", null).order("created_at", { ascending: false });
  if (error) throw error;
  return (data ?? []).map((b) => ({ id: b.id, title: b.title }));
}

/**
 * A ready book's active ideas in the order a palace takes them: core first, then useful, then nice to know, then unranked (the book's own ranking,
 * when there is one); within each, the book's own order (rank, then title). Null when it is not one of the person's ready books.
 */
export async function bookIdeas(client: TypedClient, userId: string, bookId: string): Promise<{ title: string; ideas: BookIdea[] } | null> {
  const book = await client.from("books").select("id, title").eq("user_id", userId).eq("id", bookId).eq("status", "ready").is("deleted_at", null).maybeSingle();
  if (book.error) throw book.error;
  if (!book.data) return null;
  const lessons = await client
    .from("lessons")
    .select("id, title, core_claim, rank")
    .eq("user_id", userId)
    .eq("book_id", bookId)
    .eq("status", "active")
    .order("rank", { ascending: true, nullsFirst: false })
    .order("title", { ascending: true });
  if (lessons.error) throw lessons.error;
  const ranking = await loadBookRanking(client, userId, bookId).catch(() => ({ available: false }) as const);
  const tierOf = new Map(ranking.available && ranking.rankedAt ? [...ranking.byLesson].map(([id, r]) => [id, r.tier] as const) : []);
  const ideas = (lessons.data ?? []).map((l) => ({ lessonId: l.id, title: l.title, claim: l.core_claim ?? "", tier: tierOf.get(l.id) ?? null }));
  return { title: book.data.title, ideas: coreFirst(ideas, (i) => i.tier ?? undefined) };
}

/** A typed list as items: one per line, blanks left out; text after the first colon is the item's detail ("Milk: the oat one"). Pure. */
export function readOwnList(text: string): NewItem[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const at = line.indexOf(":");
      return at > 0 ? { item: line.slice(0, at).trim(), detail: line.slice(at + 1).trim() } : { item: line };
    })
    .filter((it) => it.item.length > 0);
}

// ---------- changing a palace

/**
 * Puts one of a palace's items on a place of its route, or takes it off (placeId null). If another item is on that place, the two swap. Three
 * small writes in an order that never puts two items on one place: the other item is taken off first, then this one moves, then the other takes
 * this one's old place.
 */
export async function moveSpot(client: TypedClient, userId: string, palaceId: string, spotId: string, placeId: string | null): Promise<boolean> {
  const spots = await client.from("palace_spots").select("id, place_id").eq("user_id", userId).eq("palace_id", palaceId);
  if (spots.error) throw spots.error;
  const mine = (spots.data ?? []).find((s) => s.id === spotId);
  if (!mine) return false;
  if (mine.place_id === placeId) return true;
  const other = placeId ? (spots.data ?? []).find((s) => s.place_id === placeId && s.id !== spotId) : undefined;
  const put = async (id: string, place: string | null) => {
    const { error } = await client.from("palace_spots").update({ place_id: place }).eq("user_id", userId).eq("palace_id", palaceId).eq("id", id);
    if (error) throw error;
  };
  if (other) await put(other.id, null);
  await put(spotId, placeId);
  if (other && mine.place_id) await put(other.id, mine.place_id);
  return true;
}

/** Changes an item's text, detail and image. An image written here is the person's own ("me"); an empty one has no maker. */
export async function saveSpot(client: TypedClient, userId: string, palaceId: string, spotId: string, spot: { item: string; detail: string; image: string }): Promise<boolean> {
  const item = fitText(spot.item, LIMITS.item);
  if (!item) throw new Error("an item needs text");
  const image = fitText(spot.image, LIMITS.image);
  const { data, error } = await client
    .from("palace_spots")
    .update({ item, detail: fitText(spot.detail, LIMITS.detail), image, image_by: image ? "me" : null })
    .eq("user_id", userId)
    .eq("palace_id", palaceId)
    .eq("id", spotId)
    .select("id");
  if (error) throw error;
  return (data ?? []).length > 0;
}

/** Adds items to a palace, on its free places in route order (the rest wait without a place). */
export async function addSpots(client: TypedClient, userId: string, palaceId: string, items: readonly NewItem[]): Promise<boolean> {
  const palace = await loadPalace(client, userId, palaceId);
  if (!palace) return false;
  const fitted = items.map((it) => ({ item: fitText(it.item, LIMITS.item), detail: fitText(it.detail ?? "", LIMITS.detail), lessonId: it.lessonId ?? null })).filter((it) => it.item);
  const total = palace.placed.filter((p) => p.spot).length + palace.unplaced.length + fitted.length;
  if (total > LIMITS.places) throw new Error(`a palace holds at most ${LIMITS.places} items`);
  if (fitted.length === 0) return true;
  const free = palace.placed.filter((p) => !p.spot).map((p) => p.place.id);
  const rows = placeItems(free, fitted).map(({ placeId, item }) => ({ user_id: userId, palace_id: palaceId, route_id: palace.routeId, place_id: placeId, lesson_id: item.lessonId, item: item.item, detail: item.detail }));
  const { error } = await client.from("palace_spots").insert(rows);
  if (error) throw error;
  return true;
}

/** Removes one item from a palace. */
export async function removeSpot(client: TypedClient, userId: string, palaceId: string, spotId: string): Promise<void> {
  const { error } = await client.from("palace_spots").delete().eq("user_id", userId).eq("palace_id", palaceId).eq("id", spotId);
  if (error) throw error;
}

// ---------- walks

export type Direction = "forward" | "backward";

/**
 * Logs one learning walk through a palace (forward or backward) and when it was last walked. The number of places walked is counted here from the
 * palace itself (its placed items), not taken from the screen. False when the palace is not the person's, or has no placed item to walk.
 */
export async function recordLearnWalk(client: TypedClient, userId: string, palaceId: string, direction: Direction): Promise<boolean> {
  const palace = await loadPalace(client, userId, palaceId);
  if (!palace) return false;
  const total = palace.placed.filter((p) => p.spot).length;
  if (total === 0) return false;
  const when = new Date();
  const now = when.toISOString();
  const walk = await client.from("palace_walks").insert({ user_id: userId, palace_id: palaceId, mode: "learn", direction, total, walked_at: now });
  if (walk.error) throw walk.error;
  await markWalked(client, userId, palaceId, now, nextRung(palace.ladderStep, { mode: "learn" }, when));
  return true;
}

/**
 * Logs one recall walk: the person was shown each place and marked what they got. Places and the count are read from the palace itself; `missed` is
 * the person's own marks (item ids), kept only where they are items placed on this palace. Null when the palace is not theirs or has nothing placed.
 */
export async function recordRecallWalk(
  client: TypedClient,
  userId: string,
  palaceId: string,
  direction: Direction,
  missed: readonly string[],
): Promise<{ total: number; recalled: number; missed: string[]; dueAt: string | null } | null> {
  const palace = await loadPalace(client, userId, palaceId);
  if (!palace) return null;
  const placed = palace.placed.flatMap((p) => (p.spot ? [p.spot.id] : []));
  if (placed.length === 0) return null;
  const marked = new Set(missed);
  const lost = placed.filter((id) => marked.has(id));
  const total = placed.length;
  const recalled = total - lost.length;
  const when = new Date();
  const now = when.toISOString();
  const walk = await client.from("palace_walks").insert({ user_id: userId, palace_id: palaceId, mode: "recall", direction, total, recalled, missed: lost, walked_at: now });
  if (walk.error) throw walk.error;
  const rung = nextRung(palace.ladderStep, { mode: "recall", total, missed: lost.length }, when);
  await markWalked(client, userId, palaceId, now, rung);
  return { total, recalled, missed: lost, dueAt: rung?.dueAt?.toISOString() ?? palace.dueAt };
}

/** When the palace was last walked and, when the walk moves it, its new rung and when it is due. */
async function markWalked(client: TypedClient, userId: string, palaceId: string, now: string, rung: Rung | null): Promise<void> {
  const change = rung ? { last_walk_at: now, ladder_step: rung.step, due_at: rung.dueAt?.toISOString() ?? null } : { last_walk_at: now };
  const { error } = await client.from("palaces").update(change).eq("user_id", userId).eq("id", palaceId);
  if (error) throw error;
}

// ---------- review

export interface DuePalace {
  id: string;
  title: string;
  spotCount: number;
  ladderStep: number;
  dueAt: string;
}

/** The person's palaces that are due now, longest overdue first. `available` false before the database file. */
export async function listDuePalaces(client: TypedClient, userId: string, now: Date): Promise<{ available: boolean; palaces: DuePalace[] }> {
  const all = await listPalaces(client, userId);
  const due = all.palaces
    .filter((p): p is ListedPalace & { dueAt: string } => p.dueAt !== null && p.spotCount > 0 && isDue(p.dueAt, now))
    .sort((a, b) => a.dueAt.localeCompare(b.dueAt))
    .map((p) => ({ id: p.id, title: p.title, spotCount: p.spotCount, ladderStep: p.ladderStep, dueAt: p.dueAt }));
  return { available: all.available, palaces: due };
}

export interface MissedPlace {
  palaceId: string;
  palaceTitle: string;
  spotId: string;
  place: string;
  item: string;
  walkedAt: string;
}

/** How many recent recall walks are read to find each palace's latest one. */
const RECENT_WALKS = 500;

/**
 * Places missed in each palace's latest recall walk, newest walk first. A place leaves when a later recall walk of its palace gets it. Items since
 * removed are left out. `available` false before the database file.
 */
export async function listMissedPlaces(client: TypedClient, userId: string): Promise<{ available: boolean; places: MissedPlace[] }> {
  const walks = await client.from("palace_walks").select("palace_id, missed, walked_at").eq("user_id", userId).eq("mode", "recall").order("walked_at", { ascending: false }).limit(RECENT_WALKS);
  if (walks.error) {
    if (isTableMissing(walks.error)) return { available: false, places: [] };
    throw walks.error;
  }
  const latest = new Map<string, { missed: string[]; walkedAt: string }>();
  for (const w of walks.data ?? []) if (!latest.has(w.palace_id)) latest.set(w.palace_id, { missed: w.missed ?? [], walkedAt: w.walked_at });
  const wanted = [...latest.values()].flatMap((w) => w.missed);
  if (wanted.length === 0) return { available: true, places: [] };

  const spots = await client.from("palace_spots").select("id, palace_id, place_id, item").eq("user_id", userId).in("id", wanted);
  if (spots.error) throw spots.error;
  const placeIds = (spots.data ?? []).flatMap((s) => (s.place_id ? [s.place_id] : []));
  const [places, palaces] = await Promise.all([
    placeIds.length ? client.from("route_places").select("id, name").eq("user_id", userId).in("id", placeIds) : Promise.resolve({ data: [], error: null }),
    client.from("palaces").select("id, title").eq("user_id", userId).in("id", [...latest.keys()]),
  ]);
  if (places.error) throw places.error;
  if (palaces.error) throw palaces.error;
  const placeName = new Map((places.data ?? []).map((p) => [p.id, p.name]));
  const title = new Map((palaces.data ?? []).map((p) => [p.id, p.title]));
  const spot = new Map((spots.data ?? []).map((s) => [s.id, s]));

  const out: MissedPlace[] = [];
  for (const [palaceId, walk] of latest) {
    if (!title.has(palaceId)) continue;
    for (const id of walk.missed) {
      const s = spot.get(id);
      // still on this palace and still on a place
      if (!s || s.palace_id !== palaceId || !s.place_id) continue;
      out.push({ palaceId, palaceTitle: title.get(palaceId)!, spotId: id, place: placeName.get(s.place_id) ?? "", item: s.item, walkedAt: walk.walkedAt });
    }
  }
  return { available: true, places: out };
}
