import Link from "next/link";
import { Castle } from "lucide-react";
import type { DuePalace } from "@/lib/self-mastery/palaces/store";

export const DUE_FAILED = "Palace walks due couldn't be loaded just now. Reload to try again.";

/** Where a due walk starts: right after learning (rung 1) the book's backward walk, after that an ordinary recall. */
export const walkHref = (p: Pick<DuePalace, "id" | "ladderStep">) => `/library/palaces/${p.id}/walk?mode=recall${p.ladderStep <= 1 ? "&dir=backward" : ""}`;

/** "Palace walks due" on the Review page. Nothing at all when none is due or palaces aren't set up; a failed read is said, never shown as "none due". */
export function DuePalaces({ due }: { due: { available: boolean; palaces: DuePalace[] } | null }) {
  if (due === null) {
    return (
      <p className="text-sm text-muted-foreground" role="status" data-testid="due-palaces-failed">
        {DUE_FAILED}
      </p>
    );
  }
  if (!due.available || due.palaces.length === 0) return null;
  const places = due.palaces.reduce((n, p) => n + p.spotCount, 0);
  return (
    <section className="flex flex-col gap-3 rounded-2xl border border-border/40 bg-card p-4" aria-labelledby="due-palaces" data-testid="due-palaces">
      <div>
        <h2 id="due-palaces" className="text-base font-medium">
          Palace walks due
        </h2>
        <p className="text-xs text-muted-foreground">
          {due.palaces.length} {due.palaces.length === 1 ? "palace" : "palaces"}, {places} {places === 1 ? "place" : "places"} in all. Walk each one from memory.
        </p>
      </div>
      <ul className="flex flex-col gap-2">
        {due.palaces.map((p) => (
          <li key={p.id}>
            <Link href={walkHref(p)} className="flex min-h-11 items-center gap-3 rounded-xl border border-border/40 p-3 transition-colors hover:border-border focus-visible:outline-2">
              <Castle className="size-5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="flex min-w-0 flex-col">
                <span className="truncate text-sm font-medium text-foreground">{p.title}</span>
                <span className="text-xs text-muted-foreground">
                  {p.spotCount} {p.spotCount === 1 ? "place" : "places"}
                  {p.ladderStep <= 1 ? " · walk it backward" : ""}
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
