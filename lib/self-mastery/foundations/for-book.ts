import "server-only";
import { hasUsableIngestionKey } from "@/lib/ai/gateway";
import { getProfile, requireUser } from "@/lib/supabase/auth";
import { loadBookFoundations, type Needs } from "./store";

/** What the book page shows about foundations. "failed": it couldn't be read, which is never "not looked for". */
export type FoundationsView =
  | { status: "failed" }
  | { status: "not_set_up" }
  | { status: "ok"; foundOn: string | null; links: number; dropped: number; added: number; ideas: number; hasKey: boolean };

export interface FoundationsForPage {
  view: FoundationsView;
  /** Null when there is nothing saved to show. */
  needs: Needs | null;
}

const day = (iso: string, timezone: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: timezone }).format(new Date(iso));

/** Never breaks the book page. */
export async function loadFoundationsForBook(bookId: string, lessonIds: readonly string[]): Promise<FoundationsForPage> {
  try {
    const { supabase, userId } = await requireUser();
    const saved = await loadBookFoundations(supabase, userId, bookId);
    if (!saved.available) return { view: { status: "not_set_up" }, needs: null };
    const timezone = (await getProfile())?.timezone ?? "UTC";
    // a failed key check only hides the button
    const hasKey = (await hasUsableIngestionKey(supabase, userId).catch(() => ({ usable: false }))).usable;
    const found = saved.foundAt !== null;
    // only links between ideas the page shows count
    const shown = new Set(lessonIds);
    const needs: Needs = new Map();
    let links = 0;
    for (const [id, mine] of saved.needs) {
      const here = shown.has(id) ? mine.filter((m) => shown.has(m)) : [];
      if (here.length > 0) needs.set(id, here);
      links += here.length;
    }
    return {
      view: {
        status: "ok",
        foundOn: saved.foundAt ? day(saved.foundAt, timezone) : null,
        links,
        dropped: saved.dropped,
        added: found ? lessonIds.filter((id) => !saved.sent.has(id)).length : 0,
        ideas: lessonIds.length,
        hasKey,
      },
      needs: found ? needs : null,
    };
  } catch {
    return { view: { status: "failed" }, needs: null };
  }
}
