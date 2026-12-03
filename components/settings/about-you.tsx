"use client";

import { useState, useTransition } from "react";
import { saveAboutYou } from "@/app/(app)/settings/about-actions";
import { runSave, type SaveProblem } from "@/lib/client/run-save";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { ABOUT_KEYS, ABOUT_LABELS, ABOUT_LIMITS, EMPTY_ABOUT, cleanAbout, isEmptyAbout, type AboutYou } from "@/lib/self-mastery/own-context/fields";

const HINTS: Record<keyof AboutYou, string> = {
  role: "For example: I run a small cleaning company.",
  businesses: "What you work on, in a few lines.",
  goals: "What you are trying to get better at.",
};

/** Settings > About you: three optional fields, kept for examples on lessons. "Saved." only once the server has said so; a failure keeps what was typed. */
export function AboutYouSettings({ initial }: { initial: AboutYou }) {
  const [about, setAbout] = useState(initial);
  const [saved, setSaved] = useState(initial);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [isPending, startTransition] = useTransition();

  function save(next: AboutYou) {
    const cleaned = cleanAbout(next);
    setProblem(null);
    if (!cleaned.ok) {
      setMessage({ ok: false, text: cleaned.message });
      return;
    }
    setMessage(null);
    const done = (stored: AboutYou) => {
      setSaved(stored);
      setAbout(stored);
      setProblem(null);
      setMessage({ ok: true, text: isEmptyAbout(stored) ? "Cleared." : "Saved." });
    };
    startTransition(async () => {
      // saving the same text twice is the same row, so trying again is safe
      const outcome = await runSave(() => saveAboutYou(cleaned.about), {
        onLate: (late) => {
          if (late.ok && late.value.ok) done(late.value.about);
        },
      });
      if (!outcome.ok) setProblem({ failure: outcome.failure, message: outcome.message });
      else if (!outcome.value.ok) setMessage({ ok: false, text: outcome.value.message });
      else done(outcome.value.about);
    });
  }

  return (
    <div className="flex flex-col gap-3" data-testid="about-you">
      <p className="text-xs text-muted-foreground">
        Optional. Only you can see it. It is sent to your own AI provider only when you ask for an example from your world or more on an idea on a lesson, or for
        scenario questions on a book or a lesson. What was already written stays until you ask for it again; examples can be removed on their lessons.
      </p>
      {ABOUT_KEYS.map((key) => (
        <label key={key} className="flex flex-col gap-1">
          <span className="text-sm">{ABOUT_LABELS[key]}</span>
          <textarea
            rows={key === "role" ? 1 : 3}
            maxLength={ABOUT_LIMITS[key]}
            value={about[key]}
            onChange={(e) => {
              setAbout({ ...about, [key]: e.target.value });
              setMessage(null);
            }}
            aria-label={ABOUT_LABELS[key]}
            placeholder={HINTS[key]}
            className="min-h-11 w-full rounded-md border bg-background px-2 py-2 text-base sm:text-sm"
          />
        </label>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => save(about)} disabled={isPending} className="min-h-11 rounded-md border px-3 disabled:opacity-50">
          {isPending ? "Saving…" : "Save"}
        </button>
        {!isEmptyAbout(saved) ? (
          <button type="button" onClick={() => save(EMPTY_ABOUT)} disabled={isPending} className="min-h-11 rounded-md border px-3 disabled:opacity-50">
            Clear
          </button>
        ) : null}
        {message ? (
          <span role="status" className={message.ok ? "text-xs text-muted-foreground" : "text-xs text-destructive"}>
            {message.text}
          </span>
        ) : null}
        {problem ? <SaveProblemNotice problem={problem} /> : null}
      </div>
    </div>
  );
}
