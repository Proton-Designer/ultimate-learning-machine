"use client";

import { useState, useTransition } from "react";
import { saveReminderTime } from "@/app/(app)/settings/ai-settings-actions";
import { runSave, type SaveProblem } from "@/lib/client/run-save";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { validateReminderTime } from "@/lib/settings/ai-reminder-rules";

/** Settings > Notifications: when the one daily "cards are due" reminder comes, in the person's own time zone. */
export function ReminderTime({ initial }: { initial: string }) {
  const [time, setTime] = useState(initial);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [isPending, startTransition] = useTransition();

  function save() {
    const invalid = validateReminderTime(time);
    if (invalid) return setMessage({ ok: false, text: invalid });
    setMessage(null);
    setProblem(null);
    startTransition(async () => {
      const outcome = await runSave(() => saveReminderTime(time), { failedMessage: "Couldn't save the reminder time. Try again." });
      if (!outcome.ok) setProblem({ failure: outcome.failure, message: outcome.message });
      else setMessage(outcome.value.ok ? { ok: true, text: "Saved." } : { ok: false, text: outcome.value.message });
    });
  }

  return (
    <div className="flex flex-col gap-2 border-t border-border/40 pt-3" data-testid="reminder-time">
      <label className="flex flex-col gap-1">
        <span className="text-sm">Reminder time</span>
        <input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="Reminder time" className="h-11 w-36 rounded-xl border bg-background px-3" />
        <span className="text-xs text-muted-foreground">One reminder a day at this time, only when cards are due.</span>
      </label>
      <div className="flex items-center gap-3">
        <button type="button" onClick={save} disabled={isPending} className="min-h-11 rounded-full border border-border px-5 text-sm font-medium hover:bg-accent hover:text-accent-foreground disabled:opacity-60">
          {isPending ? "Saving…" : "Save time"}
        </button>
        {message ? (
          <p role="status" className={message.ok ? "text-sm text-primary" : "text-sm text-[var(--accent-noise)]"}>
            {message.text}
          </p>
        ) : null}
      </div>
      {problem ? <SaveProblemNotice problem={problem} /> : null}
    </div>
  );
}
