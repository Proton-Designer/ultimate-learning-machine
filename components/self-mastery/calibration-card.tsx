import type { OverconfidenceVerdict } from "@/lib/self-mastery/overconfidence";

const LEVEL_LABEL = { sure: "Sure", think_so: "Think so", guessing: "Guessing" } as const;

const pct = (rate: number) => `${Math.round(rate * 100)}%`;

/**
 * "How sure you were, and how it turned out": compares the confidence tapped before revealing an answer with the rating
 * given afterwards. Plain and honest: with too little history it says so and draws no conclusion.
 */
export function CalibrationCard({ verdict }: { verdict: OverconfidenceVerdict }) {
  return (
    <section aria-labelledby="calibration-heading" className="flex flex-col gap-2 rounded-2xl border border-border/40 bg-card p-4" data-testid="calibration-card">
      <h2 id="calibration-heading" className="text-sm font-medium">
        How sure you were
      </h2>
      {verdict.status === "insufficient_data" ? (
        <p className="text-sm text-muted-foreground">
          Not enough yet to say anything useful: {verdict.sampleSize} of the {verdict.minimumRequired} reviews it takes, counting only reviews where you tapped how sure you were.
        </p>
      ) : (
        <>
          <p className="text-sm">
            {verdict.status === "overconfident"
              ? `When you say "Sure", you remember it ${pct(verdict.sureActualCorrectRate)} of the time. That feels surer than it is: check those cards a little harder before revealing.`
              : "Your confidence matches how it turns out. When you say you're sure, you usually are."}
          </p>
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
    </section>
  );
}
