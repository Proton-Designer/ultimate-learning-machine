import "server-only";
import { normalizeTitle } from "@/lib/self-mastery/ingestion/merge";
import { alike, stemmed, type Stemmed } from "@/lib/self-mastery/more-ideas/alike";
import { requireUser } from "@/lib/supabase/auth";

/**
 * The ideas found in a book that were not chosen when it was processed (a book starts with 6 to 60, by its length). Saved, not studied, no cards.
 * Processing also sets aside repeats of a chosen idea: one with the same title as an idea in the book, or as one earlier in this list, is left out. A repeat
 * under another title can't be told from a new idea here; the screen says so. One that uses much the same words as an idea in the book, or as one
 * earlier in this list, stays and is marked with that idea's title (alike.ts, which says what it cannot see).
 */
export const SHOWN = 50;
const PAGE = 1000;
export interface MoreIdeas {
  total: number;
  ideas: { id: string; title: string; like?: string }[];
}

export async function loadMoreIdeas(bookId: string): Promise<MoreIdeas | "failed"> {
  const { supabase, userId } = await requireUser();
  const titles: string[] = [];
  const chosen: { title: string; claim: string | null }[] = [];
  const waiting: { id: string; title: string; claim: string | null }[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("lessons")
      .select("id, title, core_claim, status")
      .eq("user_id", userId)
      .eq("book_id", bookId)
      .in("status", ["active", "archived"])
      .order("page_ref", { ascending: true, nullsFirst: false })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) return "failed";
    for (const row of data ?? []) {
      if (row.status === "active") {
        titles.push(normalizeTitle(row.title));
        chosen.push({ title: row.title, claim: row.core_claim });
      } else waiting.push({ id: row.id, title: row.title, claim: row.core_claim });
    }
    if ((data ?? []).length < PAGE) break;
  }
  const taken = new Set(titles);
  const ideas = waiting.filter((idea) => {
    const title = normalizeTitle(idea.title);
    if (taken.has(title)) return false;
    taken.add(title);
    return true;
  });
  const before: { title: string; words: Stemmed }[] = chosen.map((idea) => ({ title: idea.title, words: stemmed(idea) }));
  const shown = ideas.slice(0, SHOWN).map(({ id, title, claim }) => {
    const words = stemmed({ title, claim });
    const like = before.find((other) => alike(other.words, words))?.title;
    before.push({ title, words });
    return like === undefined ? { id, title } : { id, title, like };
  });
  return { total: ideas.length, ideas: shown };
}
