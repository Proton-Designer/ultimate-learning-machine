"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/supabase/auth";
import { isTableMissing } from "@/lib/self-mastery/own-context/store";
import { LIMITS, createRoute, deleteRoute, fitText, listRoutes, renameRoute, saveRoutePlaces } from "@/lib/self-mastery/palaces/store";
import { STARTERS, type StarterKind } from "@/lib/self-mastery/palaces/starters";

/** Routes for memory palaces. WHO comes from the session first; no person id is taken. Every answer is a value the screen can show; nothing is thrown to it. */

export type RouteResult = { ok: true; routeId: string } | { ok: false; reason: "not_set_up" | "invalid" | "not_found" | "failed"; message: string };
export type RemoveResult = { ok: true } | { ok: false; reason: "in_use" | "not_found" | "failed"; message: string };

const NOT_SET_UP = "Memory palaces aren't set up on this server yet. Nothing was saved.";
const FAILED = "Couldn't save the route. Try again.";

const Id = z.string().uuid();
const PlaceIn = z.object({ id: Id.optional(), name: z.string().max(1000), note: z.string().max(2000).optional() });
const RouteIn = z.object({ routeId: Id.optional(), name: z.string().max(1000), places: z.array(PlaceIn).max(LIMITS.places * 2) });
const Kind = z.enum(["body", "car"]);

const refresh = () => {
  revalidatePath("/library/palaces");
  revalidatePath("/library/palaces/routes/[routeId]", "page");
};
const failure = (error: unknown): RouteResult => {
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
