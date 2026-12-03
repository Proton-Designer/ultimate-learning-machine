import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hasUsableIngestionKey } from "@/lib/ai/gateway";
import type { Database } from "@/lib/supabase/database.types";
import type { Concept } from "@/lib/self-mastery/concepts/build-concepts";
import { comparisonOf, type Stance } from "./rules";
import { loadComparisons } from "./store";

type TypedClient = SupabaseClient<Database>;

export type MapComparisons =
  | { status: "failed" }
  | { status: "not_set_up" }
  | { status: "ok"; hasKey: boolean; byConcept: Map<string, { stance: Stance; comparedOn: string; books: { bookTitle: string; reason: string }[] }> };

const day = (iso: string, timezone: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: timezone }).format(new Date(iso));

/** The saved comparisons of the map's shared ideas, keyed by the idea. Never breaks the map. */
export async function loadMapComparisons(client: TypedClient, userId: string, concepts: readonly Concept[], timezone: string): Promise<MapComparisons> {
  try {
    const saved = await loadComparisons(client, userId);
    if (!saved.available) return { status: "not_set_up" };
    // a failed key check only hides the buttons
    const hasKey = (await hasUsableIngestionKey(client, userId).catch(() => ({ usable: false }))).usable;
    const byConcept: Extract<MapComparisons, { status: "ok" }>["byConcept"] = new Map();
    for (const c of concepts) {
      if (c.bookCount < 2) continue;
      const found = comparisonOf(c.sources.map((s) => s.lessonId), saved.byAnchor);
      if (!found) continue;
      const books = new Map(c.sources.map((s) => [s.bookId, { bookTitle: s.bookTitle, reason: found.reasons.get(s.lessonId)! }]));
      byConcept.set(c.id, { stance: found.stance, comparedOn: day(found.comparedAt, timezone), books: [...books.values()] });
    }
    return { status: "ok", hasKey, byConcept };
  } catch {
    return { status: "failed" };
  }
}
