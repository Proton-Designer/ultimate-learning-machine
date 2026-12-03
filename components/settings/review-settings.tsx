"use client";

import { useState, useTransition } from "react";
import { saveReviewSettings } from "@/app/(app)/settings/review-settings-actions";
import { runSave, type SaveProblem } from "@/lib/client/run-save";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { NEW_KEPT } from "@/lib/self-mastery/session/queue-limits";
import {
  MAX_DAILY_NEW_LIMIT,
  MAX_SESSION_MINUTES,
  MIN_DAILY_NEW_LIMIT,
  MIN_SESSION_MINUTES,
  validateSelfMasterySettings,
  type SelfMasterySessionSettings,
} from "@/lib/self-mastery/session-settings";

/**
 * Settings > Review: how many brand-new cards may start each day, and how long a session is meant to run. "Saved." is
 * shown only once the server has said so; a refusal or a failed request shows its own message and keeps what was typed.
 */
export function ReviewSettings({ initial }: { initial: SelfMasterySessionSettings }) {
  const [newCards, setNewCards] = useState(String(initial.dailyNewLimit));
  const [minutes, setMinutes] = useState(String(initial.sessionTargetMinutes));
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [isPending, startTransition] = useTransition();

  function save() {
    // Number("") is 0: an empty field must not become a silent "no new cards".
    const next = { dailyNewLimit: newCards.trim() === "" ? Number.NaN : Number(newCards), sessionTargetMinutes: minutes.trim() === "" ? Number.NaN : Number(minutes) };
    const invalid = validateSelfMasterySettings(next);
    if (invalid) {
      setMessage({ ok: false, text: invalid });
      return;
    }
    setMessage(null);
    setProblem(null);
    startTransition(async () => {
      // The same numbers saved twice are the same row, so trying again after "may not have been saved" is safe. The typed numbers stay.
      const outcome = await runSave(() => saveReviewSettings(next), {
        failedMessage: "Couldn't save your settings. Try again.",
        onLate: (late) => {
          if (late.ok && late.value.ok) {
            setProblem(null);
            setMessage({ ok: true, text: "Saved." });
          }
        },
      });
      if (!outcome.ok) setProblem({ failure: outcome.failure, message: outcome.message });
      else setMessage(outcome.value.ok ? { ok: true, text: "Saved." } : { ok: false, text: outcome.value.message });
    });
  }

  return (
    <div className="flex flex-col gap-3" data-testid="review-settings">
      <p className="text-xs text-muted-foreground">
        A session fits your session length at your own pace. Cards that are due come first, but when new ones are waiting room is kept for up to {NEW_KEPT} of them: due cards that don&apos;t fit stay due. New cards never go over your allowance for the day.
      </p>
      <label className="flex flex-col gap-1">
        <span className="text-sm">New cards per day</span>
        <input
          type="number"
          inputMode="numeric"
          min={MIN_DAILY_NEW_LIMIT}
          max={MAX_DAILY_NEW_LIMIT}
          step={1}
          value={newCards}
          onChange={(e) => setNewCards(e.target.value)}
          aria-label="New cards per day"
          className="h-9 w-24 rounded-md border bg-background px-2"
        />
        <span className="text-xs text-muted-foreground">
          {MIN_DAILY_NEW_LIMIT}–{MAX_DAILY_NEW_LIMIT}. Cards you have already started today count against it.
        </span>
      </label>
      <label className="flex flex-col gap-1">
        <span className="text-sm">Daily session length</span>
        <input
          type="number"
          inputMode="numeric"
          min={MIN_SESSION_MINUTES}
          max={MAX_SESSION_MINUTES}
          step={1}
          value={minutes}
          onChange={(e) => setMinutes(e.target.value)}
          aria-label="Daily session length (minutes)"
          className="h-9 w-24 rounded-md border bg-background px-2"
        />
        <span className="text-xs text-muted-foreground">
          {MIN_SESSION_MINUTES}–{MAX_SESSION_MINUTES} minutes.
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={save} disabled={isPending} className="h-9 rounded-md border px-3 disabled:opacity-50">
          {isPending ? "Saving…" : "Save"}
        </button>
        {message && (
          <span role="status" className={message.ok ? "text-xs text-muted-foreground" : "text-xs text-destructive"}>
            {message.text}
          </span>
        )}
        {problem && <SaveProblemNotice problem={problem} />}
      </div>
    </div>
  );
}
