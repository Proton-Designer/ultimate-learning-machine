"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/supabase/auth";
import { isTableMissing } from "@/lib/self-mastery/own-context/store";
import {
  HOUSE_LOCKED,
  HOUSE_NOT_LEARNED,
  LIMITS,
  addSpots,
  bookIdeas,
  createPalace,
  createRoute,
  deletePalace,
  deleteRoute,
  fitText,
  listRoutes,
  markHouseLearned,
  moveSpot,
  readOwnList,
  recordLearnWalk,
  recordRecallWalk,
  removeSpot,
  renameRoute,
  saveRoutePlaces,
  saveSpot,
  createVideoRoute,
  saveVideoStops,
  VideoRouteError,
  VIDEO_ROUTE,
  addPhotoStops,
  PhotoStopError,
  removePhotoFiles,
  type NewItem,
} from "@/lib/self-mastery/palaces/store";
import { PHOTO_LIMITS, photoPath } from "@/lib/self-mastery/palaces/photo-stops";
import { VIDEO_LIMITS, stopMessage, type VideoType } from "@/lib/self-mastery/palaces/video-stops";
import { draftImages, type DraftResult } from "@/lib/self-mastery/palaces/draft-images";
import { STARTERS, type StarterKind } from "@/lib/self-mastery/palaces/starters";

/** Routes for memory palaces. WHO comes from the session first; no person id is taken. Every answer is a value the screen can show; nothing is thrown to it. */

export type RouteResult = { ok: true; routeId: string } | { ok: false; reason: "not_set_up" | "invalid" | "not_found" | "failed"; message: string };
export type RemoveResult = { ok: true } | { ok: false; reason: "in_use" | "not_found" | "failed"; message: string };

const NOT_SET_UP = "Memory palaces aren't set up on this server yet. Nothing was saved.";
const HOUSE_LOCKED_WORDS = "The ULM House can't be changed. Its places stay the same, so what you learned stays true. Nothing was saved.";
const FAILED = "Couldn't save the route. Try again.";

const Id = z.string().uuid();
const PlaceIn = z.object({ id: Id.optional(), name: z.string().max(1000), note: z.string().max(2000).optional() });
const RouteIn = z.object({ routeId: Id.optional(), name: z.string().max(1000), places: z.array(PlaceIn).max(LIMITS.places * 2) });
const Kind = z.enum(["body", "car"]);

const refresh = () => {
  revalidatePath("/library/palaces");
  revalidatePath("/library/palaces/routes/[routeId]", "page");
  revalidatePath("/library/palaces/[palaceId]", "page");
  revalidatePath("/library/palaces/[palaceId]/walk", "page");
  revalidatePath("/library/palaces/house/tour");
};
const failure = (error: unknown): Extract<RouteResult, { ok: false }> => {
  const code = typeof error === "object" && error !== null ? (error as { code?: string }).code : undefined;
  return isTableMissing({ code }) ? { ok: false, reason: "not_set_up", message: NOT_SET_UP } : { ok: false, reason: "failed", message: FAILED };
};

/** Saves a route: a new one (no routeId) or the person's existing one (its name and its places, in the order given). */
export async function saveRoute(input: { routeId?: string; name: string; places: { id?: string; name: string; note?: string }[] }): Promise<RouteResult> {
  const { supabase, userId } = await requireUser();
  const parsed = RouteIn.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid", message: "That route couldn't be read. Nothing was saved." };
  const { routeId, name, places } = parsed.data;
  const named = places.filter((p) => fitText(p.name, LIMITS.placeName).length > 0);
  if (!fitText(name, LIMITS.routeName)) return { ok: false, reason: "invalid", message: "Give the route a name." };
  if (named.length === 0) return { ok: false, reason: "invalid", message: "Add at least one place." };
  if (named.length > LIMITS.places) return { ok: false, reason: "invalid", message: `A route holds at most ${LIMITS.places} places.` };
  try {
    if (!routeId) {
      const id = await createRoute(supabase, userId, { name, places: named.map((p) => p.name) });
      refresh();
      return { ok: true, routeId: id };
    }
    if (!(await renameRoute(supabase, userId, routeId, name))) return { ok: false, reason: "not_found", message: "This route isn't there any more. Nothing was saved." };
    await saveRoutePlaces(supabase, userId, routeId, named);
    refresh();
    return { ok: true, routeId };
  } catch (error) {
    if (error instanceof Error && error.message === HOUSE_LOCKED) return { ok: false, reason: "invalid", message: HOUSE_LOCKED_WORDS };
    if (error instanceof Error && error.message === VIDEO_ROUTE) return { ok: false, reason: "invalid", message: "A video route's places are its stops: change them on the route's page. Nothing was saved." };
    return failure(error);
  }
}

/** Adds the Body List or the Car List as one of the person's routes. Pressed twice (or retried after no answer), the first copy is kept: never two. */
export async function addStarterRoute(kind: StarterKind): Promise<RouteResult> {
  const { supabase, userId } = await requireUser();
  const parsed = Kind.safeParse(kind);
  if (!parsed.success) return { ok: false, reason: "invalid", message: "There is no such starter route." };
  try {
    const { available, routes } = await listRoutes(supabase, userId);
    if (!available) return { ok: false, reason: "not_set_up", message: NOT_SET_UP };
    const had = routes.find((r) => r.kind === parsed.data);
    if (had) return { ok: true, routeId: had.id };
    const starter = STARTERS[parsed.data];
    const id = await createRoute(supabase, userId, { name: starter.name, kind: parsed.data, places: starter.places });
    refresh();
    return { ok: true, routeId: id };
  } catch (error) {
    return failure(error);
  }
}

/** Removes one of the person's routes. Refused while a palace still uses it, with the words to say so. */
export async function removeRoute(routeId: string): Promise<RemoveResult> {
  const { supabase, userId } = await requireUser();
  const id = Id.safeParse(routeId);
  if (!id.success) return { ok: false, reason: "not_found", message: "This route isn't there any more." };
  try {
    await deleteRoute(supabase, userId, id.data);
  } catch (error) {
    const code = typeof error === "object" && error !== null ? (error as { code?: string }).code : undefined;
    return code === "23503"
      ? { ok: false, reason: "in_use", message: "A palace still uses this route. Move or remove that palace first." }
      : { ok: false, reason: "failed", message: "Couldn't remove the route. Try again." };
  }
  refresh();
  return { ok: true };
}

// ---------- video routes

const StopIn = z.object({ id: Id.optional(), name: z.string().max(1000), atMs: z.number().int().min(0).max(600_000) });
/** A stop on the route's page: a video stop (atMs) or a photo stop already on the route (atMs null, with its id). */
const EditStopIn = z.object({ id: Id.optional(), name: z.string().max(1000), atMs: z.number().int().min(0).max(600_000).nullable() });
const WalkIn = z.object({
  name: z.string().max(1000),
  key: Id,
  type: z.enum(["video/mp4", "video/webm", "video/quicktime"]),
  durationMs: z.number().int().min(1000).max(600_000),
  stops: z.array(StopIn).min(1).max(VIDEO_LIMITS.maxStops),
});
const videoFailure = (error: unknown): Extract<RouteResult, { ok: false }> => {
  if (error instanceof VideoRouteError) {
    const known = ["none", "too_many", "outside", "too_close", "not_whole"] as const;
    const message = (known as readonly string[]).includes(error.message) ? stopMessage(error.message as (typeof known)[number]) : error.message;
    return { ok: false, reason: error.reason === "not_found" ? "not_found" : "invalid", message };
  }
  return failure(error);
};

/**
 * Saves a walk the browser has just uploaded to the person's own walks folder as a new video route. The server checks the stops again and that every
 * file is there before writing anything.
 */
export async function saveVideoRoute(input: { name: string; key: string; type: VideoType; durationMs: number; stops: { name: string; atMs: number }[] }): Promise<RouteResult> {
  const { supabase, userId } = await requireUser();
  const parsed = WalkIn.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid", message: "That walk couldn't be read. Nothing was saved." };
  try {
    const id = await createVideoRoute(supabase, userId, parsed.data);
    refresh();
    return { ok: true, routeId: id };
  } catch (error) {
    return videoFailure(error);
  }
}

/** Saves a video route's name and stops (names, times and frames, already uploaded): video stops in time order, photo stops (atMs null) where they are. */
export async function saveVideoStopsAction(routeId: string, name: string, stops: { id?: string; name: string; atMs: number | null }[]): Promise<RouteResult> {
  const { supabase, userId } = await requireUser();
  const id = Id.safeParse(routeId);
  const parsed = z.array(EditStopIn).min(1).max(VIDEO_LIMITS.maxStops).safeParse(stops);
  if (!id.success || !parsed.success || typeof name !== "string" || name.length > 1000) return { ok: false, reason: "invalid", message: "Those stops couldn't be read. Nothing was saved." };
  if (!fitText(name, LIMITS.routeName)) return { ok: false, reason: "invalid", message: "Give the route a name." };
  try {
    await saveVideoStops(supabase, userId, id.data, parsed.data);
    if (!(await renameRoute(supabase, userId, id.data, name))) return { ok: false, reason: "not_found", message: "This route isn't there any more." };
    refresh();
    return { ok: true, routeId: id.data };
  } catch (error) {
    return videoFailure(error);
  }
}

// ---------- photo stops

export type PhotoStopsResult =
  | { ok: true; places: { id: string; name: string }[] }
  | { ok: false; reason: "not_set_up" | "invalid" | "not_found" | "too_many" | "failed"; message: string };
const PhotoStopsIn = z.tuple([Id, Id.nullable(), z.array(Id).min(1).max(PHOTO_LIMITS.perAdd)]);

/**
 * Adds stops made from photos the browser has just uploaded to the person's own photos folder (`keys`: the file names), right after the place
 * `afterPlaceId` (null: at the start). The paths are built here from the session's own id, so only the person's own files can be named. If they
 * can't be added, the uploaded photos are removed again.
 */
export async function addPhotoStopsAction(routeId: string, afterPlaceId: string | null, keys: string[]): Promise<PhotoStopsResult> {
  const { supabase, userId } = await requireUser();
  const parsed = PhotoStopsIn.safeParse([routeId, afterPlaceId, keys]);
  if (!parsed.success) return { ok: false, reason: "invalid", message: "Those photos couldn't be read. Nothing was saved." };
  const [route, after, files] = parsed.data;
  try {
    const added = await addPhotoStops(supabase, userId, route, after, files);
    refresh();
    return { ok: true, places: added.map((p) => ({ id: p.id, name: p.name })) };
  } catch (error) {
    // a photo already on the route stays; every other upload of this try is removed
    if (!(error instanceof PhotoStopError && error.reason === "duplicate")) await removePhotoFiles(supabase, userId, files.map((k) => photoPath(userId, k))).catch(() => {});
    if (error instanceof PhotoStopError) {
      const reason = error.reason === "not_found" || error.reason === "too_many" ? error.reason : "invalid";
      return { ok: false, reason, message: error.message };
    }
    const code = typeof error === "object" && error !== null ? (error as { code?: string }).code : undefined;
    // 23514: the database doesn't take photo stops yet (docs/sql-drafts/e-photo-stops.sql not applied)
    if (code === "23514") return { ok: false, reason: "not_set_up", message: "Photo stops aren't set up on this server yet. Nothing was saved." };
    const out = failure(error);
    return out.reason === "not_set_up" ? out : { ok: false, reason: "failed", message: "Couldn't add the photo stops. Try again." };
  }
}

// ---------- palaces

export type PalaceResult = { ok: true; palaceId: string } | { ok: false; reason: "not_set_up" | "invalid" | "not_found" | "failed"; message: string };
export type ChangeResult = { ok: true } | { ok: false; message: string };

const MAX_LIST_CHARS = 60_000;
const PalaceIn = z.object({
  routeId: Id,
  title: z.string().max(1000),
  source: z.enum(["book", "own"]),
  bookId: Id.optional(),
  count: z.number().int().min(1).max(LIMITS.places).optional(),
  list: z.string().max(MAX_LIST_CHARS).optional(),
  keep: z.boolean().optional(),
});
const SpotIn = z.object({ item: z.string().max(1000), detail: z.string().max(4000), image: z.string().max(2000) });
const CHANGE_FAILED: ChangeResult = { ok: false, message: "Couldn't save that change. Try again." };
const GONE: ChangeResult = { ok: false, message: "This item isn't there any more. Reload the page." };

/**
 * A new palace on one of the person's routes. From a book, the server reads the book's ideas itself (core first) and takes the first `count`;
 * nothing the screen sends stands in for them. From the person's own list, one item per line.
 */
export async function buildPalace(input: { routeId: string; title: string; source: "book" | "own"; bookId?: string; count?: number; list?: string; keep?: boolean }): Promise<PalaceResult> {
  const { supabase, userId } = await requireUser();
  const parsed = PalaceIn.safeParse(input);
  if (!parsed.success) return { ok: false, reason: "invalid", message: "That palace couldn't be read. Nothing was saved." };
  const { routeId, source, bookId, count, list, keep } = parsed.data;
  try {
    let items: NewItem[];
    let title = parsed.data.title;
    if (source === "book") {
      if (!bookId) return { ok: false, reason: "invalid", message: "Pick a book." };
      const book = await bookIdeas(supabase, userId, bookId);
      if (!book) return { ok: false, reason: "not_found", message: "That book isn't ready or isn't there any more." };
      if (book.ideas.length === 0) return { ok: false, reason: "invalid", message: "That book has no ideas to place yet." };
      items = book.ideas.slice(0, count ?? book.ideas.length).map((i) => ({ item: i.title, detail: i.claim, lessonId: i.lessonId }));
      if (!fitText(title, LIMITS.title)) title = book.title;
    } else {
      items = readOwnList(list ?? "");
      if (items.length === 0) return { ok: false, reason: "invalid", message: "Write at least one item, one per line." };
    }
    if (!fitText(title, LIMITS.title)) return { ok: false, reason: "invalid", message: "Give the palace a title." };
    if (items.length > LIMITS.places) return { ok: false, reason: "invalid", message: `A palace holds at most ${LIMITS.places} items.` };
    const palaceId = await createPalace(supabase, userId, { routeId, title, source, bookId: source === "book" ? bookId : null, keep, items });
    refresh();
    return { ok: true, palaceId };
  } catch (error) {
    if (error instanceof Error && error.message === "no such route") return { ok: false, reason: "not_found", message: "That route isn't there any more." };
    if (error instanceof Error && error.message === HOUSE_NOT_LEARNED)
      return { ok: false, reason: "invalid", message: "Learn the ULM House first. Take the tour, then build palaces on it." };
    const out = failure(error);
    return out.reason === "not_set_up" ? out : { ...out, message: "Couldn't make the palace. Try again." };
  }
}

/** Puts an item on another place of the palace's route (swapping with the item there), or takes it off (placeId null). */
export async function moveItem(palaceId: string, spotId: string, placeId: string | null): Promise<ChangeResult> {
  const { supabase, userId } = await requireUser();
  const ids = z.tuple([Id, Id, Id.nullable()]).safeParse([palaceId, spotId, placeId]);
  if (!ids.success) return GONE;
  try {
    if (!(await moveSpot(supabase, userId, ...ids.data))) return GONE;
  } catch {
    return CHANGE_FAILED;
  }
  refresh();
  return { ok: true };
}

/** Changes an item's text, detail and the image that links it to its place. */
export async function saveItem(palaceId: string, spotId: string, spot: { item: string; detail: string; image: string }): Promise<ChangeResult> {
  const { supabase, userId } = await requireUser();
  const ids = z.tuple([Id, Id]).safeParse([palaceId, spotId]);
  const body = SpotIn.safeParse(spot);
  if (!ids.success || !body.success) return GONE;
  if (!fitText(body.data.item, LIMITS.item)) return { ok: false, message: "An item can't be empty. Remove it instead." };
  try {
    if (!(await saveSpot(supabase, userId, ids.data[0], ids.data[1], body.data))) return GONE;
  } catch {
    return CHANGE_FAILED;
  }
  refresh();
  return { ok: true };
}

/** Adds items (one per line) to the palace's free places. */
export async function addItems(palaceId: string, list: string): Promise<ChangeResult> {
  const { supabase, userId } = await requireUser();
  const id = Id.safeParse(palaceId);
  const text = z.string().max(MAX_LIST_CHARS).safeParse(list);
  if (!id.success || !text.success) return GONE;
  const items = readOwnList(text.data);
  if (items.length === 0) return { ok: false, message: "Write at least one item, one per line." };
  try {
    if (!(await addSpots(supabase, userId, id.data, items))) return { ok: false, message: "This palace isn't there any more." };
  } catch (error) {
    return error instanceof Error && error.message.startsWith("a palace holds") ? { ok: false, message: `A palace holds at most ${LIMITS.places} items.` } : CHANGE_FAILED;
  }
  refresh();
  return { ok: true };
}

export async function removeItem(palaceId: string, spotId: string): Promise<ChangeResult> {
  const { supabase, userId } = await requireUser();
  const ids = z.tuple([Id, Id]).safeParse([palaceId, spotId]);
  if (!ids.success) return GONE;
  try {
    await removeSpot(supabase, userId, ...ids.data);
  } catch {
    return CHANGE_FAILED;
  }
  refresh();
  return { ok: true };
}

/** Removes a palace with its items and walks. Its route stays. */
export async function removePalace(palaceId: string): Promise<ChangeResult> {
  const { supabase, userId } = await requireUser();
  const id = Id.safeParse(palaceId);
  if (!id.success) return { ok: false, message: "This palace isn't there any more." };
  try {
    await deletePalace(supabase, userId, id.data);
  } catch {
    return { ok: false, message: "Couldn't remove the palace. Try again." };
  }
  refresh();
  return { ok: true };
}

/** Picture drafts: one request to the person's own AI, on their own press. Only empty pictures are filled. */
export async function draftPictures(palaceId: string): Promise<DraftResult> {
  const { supabase, userId } = await requireUser();
  const id = Id.safeParse(palaceId);
  if (!id.success) return { status: "blocked", blocker: "not_found" };
  const result = await draftImages(supabase, userId, id.data);
  if (result.status === "drafted") refresh();
  return result;
}

/** Marks the person's ULM House as learned: the tour's quiz was passed twice in a row. */
export async function learnHouse(routeId: string): Promise<ChangeResult> {
  const { supabase, userId } = await requireUser();
  const id = Id.safeParse(routeId);
  if (!id.success) return { ok: false, message: "Your house route isn't there any more. Reload the page." };
  try {
    if (!(await markHouseLearned(supabase, userId, id.data))) return { ok: false, message: "Your house route isn't there any more. Reload the page." };
  } catch {
    return { ok: false, message: "Couldn't save that you know the house. Try again." };
  }
  refresh();
  return { ok: true };
}

/** Logs a learning walk the person finished, forward or backward. */
export async function logLearnWalk(palaceId: string, direction: "forward" | "backward"): Promise<ChangeResult> {
  const { supabase, userId } = await requireUser();
  const input = z.tuple([Id, z.enum(["forward", "backward"])]).safeParse([palaceId, direction]);
  if (!input.success) return { ok: false, message: "This palace isn't there any more." };
  try {
    if (!(await recordLearnWalk(supabase, userId, ...input.data))) return { ok: false, message: "This palace has no items to walk." };
  } catch {
    return { ok: false, message: "Your walk couldn't be saved. The walk itself still counts in your head." };
  }
  refresh();
  return { ok: true };
}

export type RecallResult = { ok: true; total: number; recalled: number; dueAt: string | null } | { ok: false; message: string };

/** Logs a recall walk the person finished: the items they marked Missed. What they typed or said is never sent. */
export async function logRecallWalk(palaceId: string, direction: "forward" | "backward", missed: string[]): Promise<RecallResult> {
  const { supabase, userId } = await requireUser();
  const input = z.tuple([Id, z.enum(["forward", "backward"]), z.array(Id).max(LIMITS.places)]).safeParse([palaceId, direction, missed]);
  if (!input.success) return { ok: false, message: "This walk couldn't be read. Nothing was saved." };
  try {
    const out = await recordRecallWalk(supabase, userId, ...input.data);
    if (!out) return { ok: false, message: "This palace has no items to recall." };
    refresh();
    return { ok: true, total: out.total, recalled: out.recalled, dueAt: out.dueAt };
  } catch {
    return { ok: false, message: "Your score couldn't be saved. Try again." };
  }
}
