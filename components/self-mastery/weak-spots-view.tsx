import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { PageContainer } from "@/components/shell/page-container";
import { PageHeader } from "@/components/shell/page-header";
import { DRILL_MAX } from "@/lib/self-mastery/weak-spots/limits";
import { LOOK_BACK, MISSES_TO_LIST } from "@/lib/self-mastery/weak-spots/rule";
import type { WeakSpot } from "@/lib/self-mastery/weak-spots/store";
import { DrillButton } from "./drill-button";
import type { MissedPlace } from "@/lib/self-mastery/palaces/store";
import { MissedPlaces } from "@/components/palaces/missed-places";

type Missed = { available: boolean; places: MissedPlace[] } | null;

export const FAILED_WORDS = "Your weak spots couldn't be loaded just now. Reload to try again.";
export const RULE_WORDS = `An idea is listed when you pressed Again on it ${MISSES_TO_LIST} times in its last ${LOOK_BACK} answers, or once after saying you were sure. It leaves when you answer it Good or Easy on a later day.`;
export const DRILL_WORDS = `A drill asks one card for each of up to ${DRILL_MAX} of these ideas, the one you missed most recently. Each answer is an ordinary review and sets that card's next date. Good on a card that isn't due yet moves its date less than Good when it is due; Again brings it back soon, as always.`;
export const WAITING_WORDS = "Answered well since, the same day. It leaves when you answer it well on a later day.";

export function why(spot: Pick<WeakSpot, "misses" | "sureMiss">): string {
  const missed = spot.misses === 1 ? "Missed once" : `Missed ${spot.misses} times`;
  return `${missed} in the last ${LOOK_BACK} answers${spot.sureMiss ? (spot.misses === 1 ? ", after you said you were sure" : ", at least once after you said you were sure") : ""}.`;
}

function Frame({ children }: { children: React.ReactNode }) {
  return (
    <PageContainer className="max-w-2xl [overflow-wrap:anywhere]">
      <Link href="/review" className="-mb-2 inline-flex min-h-8 w-fit items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground max-sm:min-h-11">
        <ArrowLeft aria-hidden className="size-4" />
        Back to review
      </Link>
      <PageHeader title="Weak spots" description="The ideas you keep missing, worked out from your own answers." />
      {children}
    </PageContainer>
  );
}

export function WeakSpotsFailed({ missed = { available: false, places: [] } }: { missed?: Missed }) {
  return (
    <Frame>
      <p className="text-sm" role="alert">
        {FAILED_WORDS}
      </p>
      <MissedPlaces missed={missed} />
    </Frame>
  );
}

export function WeakSpotsView({ spots, missed = { available: false, places: [] } }: { spots: WeakSpot[]; missed?: Missed }) {
  const sure = spots.filter((s) => s.sureMiss).length;
  return (
    <Frame>
      <p className="text-sm text-muted-foreground" data-testid="weak-rule">
        {RULE_WORDS}
      </p>
      {spots.length === 0 ? (
        <p className="text-sm" data-testid="weak-none">
          No weak spots: none of your ideas fits that rule right now.
        </p>
      ) : (
        <>
          <div className="flex flex-col items-start gap-2 rounded-2xl border border-border/60 bg-card p-4">
            <p className="text-sm font-medium" data-testid="weak-count">
              {spots.length} {spots.length === 1 ? "idea" : "ideas"}
              {sure > 0 ? `, ${sure} of them missed after you were sure` : ""}
            </p>
            <DrillButton count={Math.min(spots.length, DRILL_MAX)} />
            <p className="text-xs text-muted-foreground">{DRILL_WORDS}</p>
          </div>
          <ul className="flex min-w-0 flex-col gap-3" aria-label="Weak spots">
            {spots.map((s) => (
              <li key={s.lessonId} className="flex min-w-0 flex-col items-start gap-1 rounded-2xl border border-border/40 bg-card p-4" data-testid="weak-spot">
                <h2 className="text-base font-semibold">{s.title}</h2>
                <p className="text-sm text-muted-foreground">{why(s)}</p>
                {s.wellSinceMiss ? <p className="text-sm text-muted-foreground">{WAITING_WORDS}</p> : null}
                <Link href={`/library/${s.bookId}#lesson-${s.lessonId}`} className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">
                  {s.bookTitle}
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      <MissedPlaces missed={missed} />
    </Frame>
  );
}
