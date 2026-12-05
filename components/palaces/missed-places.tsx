import Link from "next/link";
import type { MissedPlace } from "@/lib/self-mastery/palaces/store";

export const MISSED_FAILED = "Missed palace places couldn't be loaded just now. Reload to try again.";
export const MISSED_RULE = "A place is listed when the latest recall of its palace missed it. It leaves when a later recall gets it.";

/** The palace places missed in each palace's latest recall, on the Weak spots page. Nothing when there are none or palaces aren't set up. */
export function MissedPlaces({ missed }: { missed: { available: boolean; places: MissedPlace[] } | null }) {
  if (missed === null) {
    return (
      <p className="text-sm text-muted-foreground" role="status" data-testid="missed-places-failed">
        {MISSED_FAILED}
      </p>
    );
  }
  if (!missed.available || missed.places.length === 0) return null;
  return (
    <section className="flex flex-col gap-3" aria-labelledby="missed-places" data-testid="missed-places">
      <div>
        <h2 id="missed-places" className="text-base font-medium">
          Palace places you missed
        </h2>
        <p className="text-xs text-muted-foreground">{MISSED_RULE} A miss usually means the picture was too weak.</p>
      </div>
      <ul className="flex min-w-0 flex-col gap-3">
        {missed.places.map((m) => (
          <li key={m.spotId} className="flex min-w-0 flex-col items-start gap-1 rounded-2xl border border-border/40 bg-card p-4" data-testid="missed-place">
            <span className="text-sm">
              <span className="text-muted-foreground">{m.place}:</span> <span className="font-medium">{m.item}</span>
            </span>
            <span className="text-xs text-muted-foreground">{m.palaceTitle}</span>
            <Link href={`/library/palaces/${m.palaceId}?edit=${m.spotId}#spot-${m.spotId}`} className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">
              Fix the picture
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
