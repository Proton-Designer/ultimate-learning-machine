import type { GoalPoints as Points } from "@/lib/self-mastery/goals/rule";

export const GOAL_POINTS_FAILED = "The points per goal couldn't be loaded just now. Reload to try again.";
export const GOAL_POINTS_NONE = "No goals yet. Open a book and name the side of yourself it helps.";

/** "My desired self": points per goal (card F24). `goals` is null while goals aren't set up (nothing is shown), "failed" when they couldn't be read. */
export function GoalPoints({ goals }: { goals: Points[] | null | "failed" }) {
  if (goals === null) return null;
  return (
    <section aria-labelledby="goals-heading" className="flex min-w-0 flex-col gap-2 rounded-2xl border border-border/40 bg-card p-4" data-testid="goal-points">
      <h2 id="goals-heading" className="text-sm font-medium">
        My desired self
      </h2>
      {goals === "failed" ? (
        <p className="text-sm text-muted-foreground">{GOAL_POINTS_FAILED}</p>
      ) : goals.length === 0 ? (
        <p className="text-sm text-muted-foreground">{GOAL_POINTS_NONE}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {goals.map((g) => (
            <li key={g.goal} className="flex min-w-0 flex-wrap justify-between gap-x-3 text-sm">
              <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{g.goal}</span>
              <span className="tabular-nums text-muted-foreground">
                {g.xp.total.toLocaleString("en-US")} points, {g.xp.week.toLocaleString("en-US")} in the last 7 days, {g.books} {g.books === 1 ? "book" : "books"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
