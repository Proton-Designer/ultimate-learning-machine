import type { SupabaseClient } from "@supabase/supabase-js";

import type { Database } from "@/lib/supabase/database.types";

/** The signed-in person's own client. Every function here asks for their own rows; the database holds the same rule. */
export type Client = SupabaseClient<Database>;

const PAGE = 1000;
const IDS = 100;

type Answer<T> = { data: T[] | null; error: unknown };

/** Every row of a read: a database answers with at most 1000 at a time. A failed page throws: it is never "no more". */
export async function allRows<T>(read: (from: number, to: number) => PromiseLike<Answer<T>>): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await read(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if ((data ?? []).length < PAGE) return rows;
  }
}

/** Rows for a long list of ids, asked for in groups (ids travel in the address of a read). No ids means no read. */
export async function rowsOfIds<T>(ids: readonly string[], read: (group: string[], from: number, to: number) => PromiseLike<Answer<T>>): Promise<T[]> {
  const rows: T[] = [];
  for (let at = 0; at < ids.length; at += IDS) {
    const group = ids.slice(at, at + IDS);
    rows.push(...(await allRows<T>((from, to) => read(group, from, to))));
  }
  return rows;
}
