import type { WeeklyRecap } from "@/lib/self-mastery/weekly-recap";

function dayLabel(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(y, m - 1, d)));
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Last week at a glance, above the library grid. `recap === null` means it could not be worked out: say so, never show numbers then.
 * Too few reviews: say so plainly with the real counts and no percentage.
 */
export function WeeklyRecapCard({ recap }: { recap: WeeklyRecap | null }) {
  if (!recap) {
    return (
      <section data-testid="weekly-recap-card" aria-label="Last week" className="rounded-xl border border-border p-4 text-sm text-muted-foreground">
        <p role="status">Last week&apos;s recap isn&apos;t available right now. Try again in a moment.</p>
      </section>
    );
  }
  const range = `${dayLabel(recap.weekStart)} – ${dayLabel(recap.weekEnd)}`;
  if (recap.kind === "too_little") {
    return (
      <section data-testid="weekly-recap-card" aria-label="Last week" className="flex flex-col gap-1 rounded-xl border border-border p-4">
        <h2 className="text-sm font-medium">Last week · {range}</h2>
        <p data-testid="weekly-recap-too-little" className="text-sm text-muted-foreground">
          {recap.reviews === 0
            ? `No reviews last week. A recap appears after a week with at least ${recap.needed} reviews.`
            : `Only ${plural(recap.reviews, "review", "reviews")} last week, so there isn't enough to say how much you remembered. A recap appears after a week with at least ${recap.needed}.`}
        </p>
      </section>
    );
  }
  const change =
    recap.trend === "none" || recap.changePoints === null
      ? "Nothing to compare with: the week before had too few reviews."
      : recap.trend === "flat"
        ? "About the same as the week before."
        : `${recap.trend === "up" ? "Up" : "Down"} ${Math.abs(recap.changePoints)} ${Math.abs(recap.changePoints) === 1 ? "point" : "points"} from the week before.`;
  return (
    <section data-testid="weekly-recap-card" aria-label="Last week" className="flex flex-col gap-2 rounded-xl border border-border p-4">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-medium">Last week · {range}</h2>
        <span data-testid="weekly-recap-remembered" className="shrink-0 whitespace-nowrap font-mono text-sm font-semibold tabular-nums">
          {recap.rememberedPct}% remembered
        </span>
      </div>
      <p className="text-sm text-muted-foreground">
        {plural(recap.reviews, "review", "reviews")} on {plural(recap.daysStudied, "day", "days")} of 7. <span data-testid="weekly-recap-change">{change}</span>
      </p>
      <p data-testid="weekly-recap-definition" className="text-xs text-muted-foreground">
        Remembered means you didn&apos;t rate it Again.
      </p>
      {recap.strongestBook && recap.weakestBook ? (
        <div className="flex flex-col gap-0.5 text-xs text-muted-foreground">
          <span data-testid="weekly-recap-strongest">Strongest: {recap.strongestBook.title} ({recap.strongestBook.rememberedPct}%)</span>
          <span data-testid="weekly-recap-weakest">Weakest: {recap.weakestBook.title} ({recap.weakestBook.rememberedPct}%)</span>
        </div>
      ) : null}
    </section>
  );
}
