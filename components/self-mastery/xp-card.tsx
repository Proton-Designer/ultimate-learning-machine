import { XP_APPLIED, XP_FREE_RECALL, XP_RECALL, XP_TEST, type Xp } from "@/lib/self-mastery/xp/rule";

export const XP_FAILED = "Your points couldn't be loaded just now. Reload to try again.";
export const XP_RULE = [
  `${XP_RECALL} for a card you rate Good or Easy (once a day per card)`,
  `${XP_FREE_RECALL} for an idea you mark as remembered in "Write all you remember" (once a day per idea)`,
  `${XP_APPLIED} for a check-in answered "I do this now" (once per lesson)`,
  `${XP_TEST} for passing a book's final test (once per book)`,
];
export const XP_NOT = "Nothing for swiping, time spent or opening a page. Deleting a book takes away its points.";

/** Points for recalling and applying (card F22). `xp` is null when they couldn't be read: never shown as none. */
export function XpCard({ xp }: { xp: Xp | null }) {
  return (
    <section aria-labelledby="xp-heading" className="flex min-w-0 flex-col gap-2 rounded-2xl border border-border/40 bg-card p-4" data-testid="xp-card">
      <h2 id="xp-heading" className="text-sm font-medium">
        Points
      </h2>
      {xp === null ? (
        <p className="text-sm text-muted-foreground">{XP_FAILED}</p>
      ) : (
        <>
          <p className="text-2xl font-semibold tabular-nums">
            {xp.total.toLocaleString("en-US")} <span className="text-sm font-normal text-muted-foreground">in all, {xp.week.toLocaleString("en-US")} in the last 7 days</span>
          </p>
          <p className="text-xs text-muted-foreground">
            Cards {xp.recall}, written recall {xp.freeRecall}, applied {xp.applied}, final tests {xp.tests}
          </p>
        </>
      )}
      <details className="text-xs text-muted-foreground">
        <summary className="flex min-h-11 cursor-pointer items-center underline underline-offset-4">How points work</summary>
        <ul className="flex list-disc flex-col gap-1 pl-5">
          {XP_RULE.map((r) => (
            <li key={r}>{r}</li>
          ))}
        </ul>
        <p className="mt-2">{XP_NOT}</p>
      </details>
    </section>
  );
}
