"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/supabase/auth";
import { failureOf, type GroupFailure } from "@/lib/groups/store";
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
  const { supabase } = await requireUser();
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
  return done(error);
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
