import Link from "next/link";
import type { OverconfidenceVerdict } from "@/lib/self-mastery/overconfidence";
import type { WeakSpot } from "@/lib/self-mastery/weak-spots/store";

const LEVEL_LABEL = { sure: "Sure", think_so: "Think so", guessing: "Guessing" } as const;

const pct = (rate: number) => `${Math.round(rate * 100)}%`;

export const COMPARE_FAILED = "How your answers turned out against how sure you were couldn't be loaded just now. Reload to try again.";
export const SURE_FAILED = "The ideas you were sure of and missed couldn't be loaded just now. Reload to try again.";
export const SURE_NONE = "None right now: no idea on your weak spots list has a miss after \"Sure\".";
export const SURE_ABOUT = "From your weak spots: ideas you rated Again after saying \"Sure\", in one of their last 5 answers. Newest first.";
export const TOO_FEW_SURE = "Too few answers marked \"Sure\" yet to say how those turn out.";

export interface SureMisses {
  shown: WeakSpot[];
  total: number;
}

function sureWords(verdict: Extract<OverconfidenceVerdict, { status: "calibrated" | "overconfident" }>): string {
  if (verdict.status === "overconfident") return `When you say "Sure", you remember it ${pct(verdict.sureActualCorrectRate)} of the time. That feels surer than it is: check those cards a little harder before revealing.`;
  const sure = verdict.buckets.find((b) => b.confidence === "sure");
  // "calibrated" is also what comes back when there is too little under "Sure" to judge: nothing is claimed then
  if (!sure || sure.belowMinimum || sure.actualCorrectRate === null) return TOO_FEW_SURE;
  return `When you say "Sure", you usually are right: you remember it ${pct(sure.actualCorrectRate)} of the time.`;
}

/** The ideas the person was sure of and missed (card F15). `sure` is null when they couldn't be read: never shown as none. */
function SureAndMissed({ sure }: { sure: SureMisses | null }) {
  return (
    <div className="flex min-w-0 flex-col gap-1 border-t border-border pt-3" data-testid="sure-misses">
      <h3 className="text-sm font-medium">Sure, but missed</h3>
      {sure === null ? (
        <p className="text-sm text-muted-foreground">{SURE_FAILED}</p>
      ) : sure.total === 0 ? (
        <p className="text-sm text-muted-foreground">{SURE_NONE}</p>
      ) : (
        <>
          <p className="text-xs text-muted-foreground">
            {SURE_ABOUT}
            {sure.total > sure.shown.length ? ` Showing ${sure.shown.length} of ${sure.total}.` : ""}
          </p>
          <ul aria-label="Sure, but missed" className="flex min-w-0 flex-col">
            {sure.shown.map((s) => (
              <li key={s.lessonId}>
                <Link href={`/library/${s.bookId}#lesson-${s.lessonId}`} className="flex min-h-11 min-w-0 flex-col justify-center py-1 [overflow-wrap:anywhere] focus-visible:outline-2">
                  <span className="text-sm underline underline-offset-4">{s.title}</span>
                  <span className="text-xs text-muted-foreground">{s.bookTitle}</span>
                </Link>
              </li>
            ))}
          </ul>
        </>
      )}
      <Link href="/review/weak-spots" className="inline-flex min-h-11 w-fit items-center text-sm underline underline-offset-4">
        All weak spots
      </Link>
    </div>
  );
}

/**
 * "How sure you were, and how it turned out": compares the confidence tapped before revealing an answer with the rating
 * given afterwards, and names the ideas missed after "Sure". Plain and honest: with too little history it says so and draws
 * no conclusion; a part that couldn't be read says so.
 */
export function CalibrationCard({ verdict, sure }: { verdict: OverconfidenceVerdict | null; sure: SureMisses | null }) {
  return (
    <section aria-labelledby="calibration-heading" className="flex min-w-0 flex-col gap-2 rounded-2xl border border-border/40 bg-card p-4" data-testid="calibration-card">
      <h2 id="calibration-heading" className="text-sm font-medium">
        How sure you were
      </h2>
      {verdict === null ? (
        <p className="text-sm text-muted-foreground">{COMPARE_FAILED}</p>
      ) : verdict.status === "insufficient_data" ? (
        <p className="text-sm text-muted-foreground">
          Not enough yet to compare how sure you were with how it turned out: {verdict.sampleSize} of the {verdict.minimumRequired} reviews it takes, counting only reviews where you tapped how sure you were.
        </p>
      ) : (
        <>
          <p className="text-sm">{sureWords(verdict)}</p>
          <ul className="flex flex-col gap-1 text-xs text-muted-foreground">
            {verdict.buckets.map((b) => (
              <li key={b.confidence}>
                {LEVEL_LABEL[b.confidence]}: {b.actualCorrectRate === null ? "no reviews yet" : b.belowMinimum ? `${b.sampleSize} so far, too few to read` : `${pct(b.actualCorrectRate)} remembered (${b.sampleSize})`}
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">Remembered means you rated it Good or Easy. Based on your last {verdict.totalSample} reviews with a confidence tap.</p>
        </>
      )}
      <SureAndMissed sure={sure} />
    </section>
  );
}
