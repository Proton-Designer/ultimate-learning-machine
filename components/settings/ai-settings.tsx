"use client";

import { useState, useTransition } from "react";
import { saveAiSettings } from "@/app/(app)/settings/ai-settings-actions";
import { runSave, type SaveProblem } from "@/lib/client/run-save";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { MAX_CAP_USD, MIN_CAP_USD, validateAiSettings } from "@/lib/settings/ai-reminder-rules";
import type { ModelTier, ProviderId } from "@/lib/ai/providers";

export interface AiSettingsInitial {
  capUsd: number;
  provider: ProviderId;
  modelTier: ModelTier;
  connected: ProviderId[];
  models: Record<ProviderId, { label: string; cheap: string; capable: string }>;
  preferenceUnreadable: boolean;
}

/**
 * Settings > AI: the monthly spending cap, and which provider and model every AI button uses. Only providers with a key
 * can be picked: a choice without a key would make every AI button fail. "Saved." only once the server said so.
 */
export function AiSettings({ initial }: { initial: AiSettingsInitial }) {
  const [cap, setCap] = useState(String(initial.capUsd));
  const [provider, setProvider] = useState<ProviderId>(initial.connected.includes(initial.provider) ? initial.provider : (initial.connected[0] ?? initial.provider));
  const [tier, setTier] = useState<ModelTier>(initial.modelTier);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [isPending, startTransition] = useTransition();
  const noKeys = initial.connected.length === 0;
  const model = initial.models[provider];

  function save() {
    const next = { capUsd: cap.trim() === "" ? Number.NaN : Number(cap), provider, modelTier: tier };
    const invalid = validateAiSettings(next);
    if (invalid) return setMessage({ ok: false, text: invalid });
    setMessage(null);
    setProblem(null);
    startTransition(async () => {
      const outcome = await runSave(() => saveAiSettings(next), { failedMessage: "Couldn't save your AI settings. Try again." });
      if (!outcome.ok) setProblem({ failure: outcome.failure, message: outcome.message });
      else setMessage(outcome.value.ok ? { ok: true, text: "Saved." } : { ok: false, text: outcome.value.message });
    });
  }

  return (
    <div className="flex flex-col gap-4" data-testid="ai-settings">
      <label className="flex flex-col gap-1">
        <span className="text-sm">Monthly AI cap (US dollars)</span>
        <span className="flex items-center gap-2">
          <span className="text-muted-foreground" aria-hidden>
            $
          </span>
          <input type="number" inputMode="decimal" min={MIN_CAP_USD} max={MAX_CAP_USD} step={1} value={cap} onChange={(e) => setCap(e.target.value)} aria-label="Monthly AI cap in US dollars" className="h-11 w-28 rounded-xl border bg-background px-3" />
        </span>
        <span className="text-xs text-muted-foreground">
          ${MIN_CAP_USD}–${MAX_CAP_USD}. AI buttons stop for the rest of the month once your own key has spent this much through ULM.
        </span>
      </label>

      {noKeys ? (
        <p className="text-sm text-muted-foreground" data-testid="ai-settings-no-keys">
          Add an AI key below to choose a provider and model.
        </p>
      ) : (
        <>
          <label className="flex flex-col gap-1">
            <span className="text-sm">AI provider</span>
            <select value={provider} onChange={(e) => setProvider(e.target.value as ProviderId)} aria-label="AI provider" className="h-11 w-full max-w-xs rounded-xl border bg-background px-3" disabled={initial.preferenceUnreadable}>
              {initial.connected.map((id) => (
                <option key={id} value={id}>
                  {initial.models[id].label}
                </option>
              ))}
            </select>
            <span className="text-xs text-muted-foreground">Only providers you added a key for are listed.</span>
          </label>
          <fieldset className="flex flex-col gap-2" disabled={initial.preferenceUnreadable}>
            <legend className="mb-1 text-sm">Model</legend>
            {(
              [
                ["cheap", "Standard", "Cheaper and fast. Good for almost everything.", model.cheap],
                ["capable", "Best", "Smarter lessons and feedback. Costs more per book.", model.capable],
              ] as const
            ).map(([value, label, hint, id]) => (
              <label key={value} className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border border-border/60 p-3 has-[:checked]:border-primary has-[:checked]:bg-accent/40">
                <input type="radio" name="model-tier" value={value} checked={tier === value} onChange={() => setTier(value)} className="mt-1 accent-[var(--primary)]" />
                <span className="flex flex-col">
                  <span className="text-sm font-medium">{label}</span>
                  <span className="text-xs text-muted-foreground">{hint}</span>
                  <span className="text-xs text-muted-foreground">Model: {id}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {initial.preferenceUnreadable ? <p className="text-xs text-muted-foreground">Your saved choice couldn&apos;t be read just now. Reload to change it.</p> : null}
        </>
      )}

      <div className="flex items-center gap-3">
        <button type="button" onClick={save} disabled={isPending} className="min-h-11 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground disabled:opacity-60">
          {isPending ? "Saving…" : "Save"}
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
