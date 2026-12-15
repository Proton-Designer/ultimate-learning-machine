"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getProfile, requireUser } from "@/lib/supabase/auth";
import { pushActivity } from "@/lib/groups/push";
import { failureOf, isNotThereYet, type GroupFailure } from "@/lib/groups/store";
import { NAME_MAX, SHOWN_MAX } from "@/lib/groups/words";
import { getXp } from "@/lib/self-mastery/xp/get-xp";

/** Every action of the shared library. WHO comes from the session: no person id of the caller is ever taken, and the database checks it again. */
export type GroupResult = { ok: true } | { ok: false; why: GroupFailure | "no_such_code" };

const id = z.string().uuid();
const named = (max: number) => z.string().trim().min(1).max(max);
const NOT: GroupResult = { ok: false, why: "failed" };

function done(error: { code?: string; message?: string } | null): GroupResult {
  if (error) return { ok: false, why: failureOf(error) };
  revalidatePath("/library/shared");
  return { ok: true };
}

export async function makeGroup(name: string, shownName: string): Promise<GroupResult> {
  const { supabase } = await requireUser();
  const n = named(NAME_MAX).safeParse(name);
  const s = named(SHOWN_MAX).safeParse(shownName);
  if (!n.success || !s.success) return NOT;
  const { error } = await supabase.rpc("make_group", { p_name: n.data, p_shown_name: s.data });
  return done(error);
}

export async function joinGroup(code: string, shownName: string): Promise<GroupResult> {
  const { supabase } = await requireUser();
  const c = named(100).safeParse(code);
  const s = named(SHOWN_MAX).safeParse(shownName);
  if (!c.success || !s.success) return NOT;
  const { data, error } = await supabase.rpc("join_group", { p_code: c.data, p_shown_name: s.data });
  if (!error && !data) return { ok: false, why: "no_such_code" };
  return done(error);
}

export async function leaveGroup(groupId: string): Promise<GroupResult> {
  const { supabase } = await requireUser();
  const g = id.safeParse(groupId);
  if (!g.success) return NOT;
  const { error } = await supabase.rpc("leave_group", { p_group: g.data });
  return done(error);
}

export async function changeGroupCode(groupId: string): Promise<GroupResult> {
  const { supabase } = await requireUser();
  const g = id.safeParse(groupId);
  if (!g.success) return NOT;
  const { error } = await supabase.rpc("change_group_code", { p_group: g.data });
  return done(error);
}

export async function removeMember(groupId: string, memberId: string): Promise<GroupResult> {
  const { supabase } = await requireUser();
  const g = id.safeParse(groupId);
  const m = id.safeParse(memberId);
  if (!g.success || !m.success) return NOT;
  const { error } = await supabase.rpc("remove_group_member", { p_group: g.data, p_user: m.data });
  return done(error);
}

/** The points come from the person's own rows on the server, never from the screen. */
export async function showMyPoints(groupId: string, show: boolean): Promise<GroupResult> {
  const { supabase, userId } = await requireUser();
  const g = id.safeParse(groupId);
  const on = z.boolean().safeParse(show);
  if (!g.success || !on.success) return NOT;
  let points = { total: 0, week: 0 };
  if (on.data) {
    try {
      points = await getXp();
    } catch {
      return NOT;
    }
  }
  const { error } = await supabase.rpc("set_group_points", { p_group: g.data, p_show: on.data, p_points: points.total, p_points_week: points.week });
  if (!error && on.data) await pushNow(supabase, userId);
  return done(error);
}

/** "Show my reading here": the book they read now, how far they are and their words today, sent by their own app. Off until they turn it on. */
export async function showMyReading(groupId: string, show: boolean): Promise<GroupResult> {
  const { supabase, userId } = await requireUser();
  const g = id.safeParse(groupId);
  const on = z.boolean().safeParse(show);
  if (!g.success || !on.success) return NOT;
  const { error } = await supabase.rpc("set_group_reading", { p_group: g.data, p_show: on.data });
  if (isNotThereYet(error)) return NOT;
  if (!error && on.data) await pushNow(supabase, userId);
  return done(error);
}

/** Right after turning something on, so the group sees it at once. A failure here only means the next open of the app sends it. */
async function pushNow(supabase: Awaited<ReturnType<typeof requireUser>>["supabase"], userId: string): Promise<void> {
  try {
    await pushActivity(supabase, userId, (await getProfile())?.timezone ?? "UTC", 0);
  } catch {
    // sent at the next open
  }
}

/** The server waits this long between two sends of the same person, whatever the screen asks. */
const PUSH_GAP_MS = 5 * 60_000;

/**
 * Called by the app itself when the person opens it (components/groups/group-activity-push): sends their points and reading to the groups where they
 * turned that on, and to no other. Does nothing for someone shown in no group. Signed in, it never throws; it says nothing on screen.
 */
export async function pushMyActivity(): Promise<{ ok: boolean; pushed: boolean }> {
  // signed out: refused like every action (app/(app)/__tests__/signed-out.test.ts); the caller ignores it
  const { supabase, userId } = await requireUser();
  try {
    const out = await pushActivity(supabase, userId, (await getProfile())?.timezone ?? "UTC", PUSH_GAP_MS);
    return { ok: true, pushed: out === "pushed" };
  } catch {
    return { ok: false, pushed: false };
  }
}

export async function shareBook(groupId: string, bookId: string): Promise<GroupResult> {
  const { supabase } = await requireUser();
  const g = id.safeParse(groupId);
  const b = id.safeParse(bookId);
  if (!g.success || !b.success) return NOT;
  const { error } = await supabase.rpc("share_group_book", { p_group: g.data, p_book: b.data });
  return done(error);
}

export async function stopSharingBook(groupId: string, bookId: string): Promise<GroupResult> {
  const { supabase } = await requireUser();
  const g = id.safeParse(groupId);
  const b = id.safeParse(bookId);
  if (!g.success || !b.success) return NOT;
  const { error } = await supabase.rpc("unshare_group_book", { p_group: g.data, p_book: b.data });
  return done(error);
}
