import { FREEZE_BACK_AFTER, type Streak } from "@/lib/self-mastery/streak/rule";

export const STREAK_FAILED = "Your streak couldn't be loaded just now. Reload to try again.";
export const STREAK_RULE = `A day counts when you answer a card, a final-test question, or write what you remember. One missed day is covered by a freeze; the freeze is back ${FREEZE_BACK_AFTER} days after the day it covered. A new streak starts with its freeze ready.`;

export function streakWords(s: Streak): string {
  if (s.days === 0) return "Answer one card today to start a streak.";
  if (s.freezeNeeded) return "You missed yesterday. Answer one card today and your freeze covers it.";
  if (!s.today) return "Answer one card today to keep it going.";
  return s.freezeReady ? "Done for today. Your freeze is ready if you miss a day." : "Done for today. Your freeze is used for now.";
}

/** The streak (card F23). `streak` is null when it couldn't be read: never shown as none. */
export function StreakCard({ streak }: { streak: Streak | null }) {
  return (
    <section aria-labelledby="streak-heading" className="flex min-w-0 flex-col gap-2 rounded-2xl border border-border/40 bg-card p-4" data-testid="streak-card">
      <h2 id="streak-heading" className="text-sm font-medium">
        Streak
      </h2>
      {streak === null ? (
        <p className="text-sm text-muted-foreground">{STREAK_FAILED}</p>
      ) : (
        <>
          <p className="text-2xl font-semibold tabular-nums">
            {streak.days} {streak.days === 1 ? "day" : "days"} <span className="text-sm font-normal text-muted-foreground">longest {streak.longest}</span>
          </p>
          <p className="text-sm text-muted-foreground">{streakWords(streak)}</p>
        </>
      )}
      <details className="text-xs text-muted-foreground">
        <summary className="flex min-h-11 cursor-pointer items-center underline underline-offset-4">How streaks work</summary>
        <p>{STREAK_RULE}</p>
      </details>
    </section>
  );
}
