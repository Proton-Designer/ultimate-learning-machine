import type { LessonTry, Verdict } from "@/lib/promotions/types";

/** What each saved answer is called: the words of the button that gave it. */
export const ANSWER_WORDS: Record<Verdict, string> = { adopted: "I do this now", abandoned: "Didn't stick", still_testing: "Still testing" };

/** The times this lesson was tried and what was answered, with dates. Nothing when there is no answer yet. */
export function LessonTries({ tries }: { tries: LessonTry[] }) {
  const answers = tries.reduce((n, t) => n + t.answers.length, 0);
  if (answers === 0) return null;
  return (
    <details className="w-full min-w-0 [overflow-wrap:anywhere]" data-testid="lesson-tries">
      <summary className="flex min-h-11 cursor-pointer items-center text-sm">
        What happened when you tried it ({answers} {answers === 1 ? "answer" : "answers"})
      </summary>
      <ul className="flex flex-col gap-3 pt-1">
        {tries.map((t) => (
          <li key={t.id} className="flex flex-col gap-1 rounded-md border border-border px-3 py-2">
            <p className="text-sm">{t.acceptedText}</p>
            <p className="text-xs text-muted-foreground">Started {t.startedLabel}</p>
            <ul className="flex flex-col gap-1">
              {t.answers.map((a, i) => (
                <li key={i} className="text-sm">
                  <span className="text-muted-foreground">{a.dateLabel}:</span> {ANSWER_WORDS[a.verdict]}
                  {a.whatHappened ? <span className="block whitespace-pre-line text-muted-foreground">{a.whatHappened}</span> : null}
                </li>
              ))}
            </ul>
          </li>
        ))}
      </ul>
    </details>
  );
}
