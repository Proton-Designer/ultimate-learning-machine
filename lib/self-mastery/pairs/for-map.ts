import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { hasUsableIngestionKey } from "@/lib/ai/gateway";
import type { Database } from "@/lib/supabase/database.types";
import type { Concept } from "@/lib/self-mastery/concepts/build-concepts";
import type { PairVerdict } from "./rules";
import { standingPairs } from "./search";
import { loadPairs } from "./store";

type TypedClient = SupabaseClient<Database>;

export type MapPairs =
  | { status: "failed" }
  | { status: "not_set_up" }
  | { status: "ok"; hasKey: boolean; pairs: { key: string; verdict: PairVerdict; comparedOn: string; sides: { lessonId: string; bookId: string; bookTitle: string; title: string; reason: string }[] }[] };

const day = (iso: string, timezone: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: timezone }).format(new Date(iso));

/** The saved answers about pairs, for the concept map. Never breaks the map. */
export async function loadMapPairs(client: TypedClient, userId: string, concepts: readonly Concept[], timezone: string): Promise<MapPairs> {
  try {
    const saved = await loadPairs(client, userId);
    if (!saved.available) return { status: "not_set_up" };
    // a failed key check only hides the button
    const hasKey = (await hasUsableIngestionKey(client, userId).catch(() => ({ usable: false }))).usable;
    const standing = await standingPairs(client, userId, saved.pairs, concepts);
    return { status: "ok", hasKey, pairs: standing.map((p) => ({ key: `${p.a} ${p.b}`, verdict: p.verdict, comparedOn: day(p.comparedAt, timezone), sides: p.sides })) };
  } catch {
    return { status: "failed" };
  }
}
