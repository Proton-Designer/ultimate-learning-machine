"use client";

import { useState, useTransition } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Collapsible, CollapsibleTrigger, CollapsibleContent } from "@/components/ui/collapsible";
import { saveApiKey, removeApiKey, testStoredKey, type KeyStatus } from "@/app/(app)/settings/api-key-actions";
import { runSave, SLOW_SAVE_TIMEOUT_MS, type SaveFailure } from "@/lib/client/run-save";
import { SaveProblemNotice } from "@/components/ui/save-problem";

export interface ProviderInfo {
  id: string;
  label: string;
  consoleUrl: string;
  unlocks: string;
}

/**
 * Bring-your-own-key settings.
 *
 * The tone here is load-bearing. These features cost the PERSON money, and the app is fully usable without them, so
 * this section must read as an offer that can be declined without losing anything, never as a limitation to be removed
 * by paying. No "Upgrade", no locked padlocks, no count of what is missing.
 *
 * The key itself never comes back from the server, only its last four characters, so this component cannot display or
 * leak one even by accident. Every call is wrapped: a failed request shows a message and never clears the field.
 */
type Result = { ok: boolean; message: string; failure?: SaveFailure };
const REQUEST_FAILED = "That didn't go through. Try again.";

/**
 * Connecting a key checks it with the provider and testing calls the provider, so these get the long limit: a slow answer is not cut off,
 * but no request hangs for ever. Saving the same key again, removing a key that is gone and testing again are all safe to repeat,
 * which is what a person does after "may not have been saved".
 */
async function attempt(run: () => Promise<{ ok: boolean; message: string }>): Promise<Result> {
  const outcome = await runSave(run, { timeoutMs: SLOW_SAVE_TIMEOUT_MS, failedMessage: REQUEST_FAILED });
  return outcome.ok ? outcome.value : { ok: false, message: outcome.message, failure: outcome.failure };
}

export function ApiKeySettings({
  providers,
  initialStatuses,
  storageConfigured,
}: {
  providers: ProviderInfo[];
  initialStatuses: KeyStatus[];
  storageConfigured: boolean;
}) {
  const [statuses, setStatuses] = useState<KeyStatus[]>(initialStatuses);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [result, setResult] = useState<Record<string, Result>>({});
  const [isPending, startTransition] = useTransition();

  const statusFor = (id: string) => statuses.find((s) => s.provider === id) ?? null;

  function handleSave(id: string) {
    const key = drafts[id] ?? "";
    startTransition(async () => {
      const form = new FormData();
      form.set("provider", id);
      form.set("key", key);
      const res = await attempt(() => saveApiKey(form));
      setResult((r) => ({ ...r, [id]: res }));
      if (res.ok) {
        setDrafts((d) => ({ ...d, [id]: "" }));
        setStatuses((s) => [
          ...s.filter((x) => x.provider !== id),
          { provider: id as KeyStatus["provider"], last4: key.trim().slice(-4), label: null, addedAt: new Date().toISOString() },
        ]);
      }
    });
  }

  function handleRemove(id: string) {
    startTransition(async () => {
      const res = await attempt(() => removeApiKey(id));
      setResult((r) => ({ ...r, [id]: res }));
      if (res.ok) setStatuses((s) => s.filter((x) => x.provider !== id));
    });
  }

  function handleTest(id: string) {
    startTransition(async () => {
      const res = await attempt(() => testStoredKey(id));
      setResult((r) => ({ ...r, [id]: res }));
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm text-muted-foreground">
        An AI key is what turns a book into lessons and cards, and it powers ranked search and AI feedback. A book
        can&apos;t be processed until you add a key or connect an agent. Reading, your library and the cards you already
        have work without one. The AI service charges for use, so ULM doesn&apos;t build that cost in: you connect your
        own account, and nothing is charged until you do.
      </p>

      {!storageConfigured ? (
        <p className="rounded-lg border border-border bg-muted/30 p-3 text-sm text-muted-foreground">
          Key storage isn&apos;t configured on this deployment yet, so keys can&apos;t be saved securely. Nothing
          else is affected.
        </p>
      ) : null}

      {providers.map((p) => {
        const stored = statusFor(p.id);
        const res = result[p.id];
        return (
          // Collapsed by default, open by default only when connected, so a provider already set up still shows its
          // status without a click.
          <Collapsible key={p.id} defaultOpen={!!stored} className="flex flex-col gap-3 rounded-xl border border-border p-4">
            <CollapsibleTrigger className="group -my-2 flex min-h-11 flex-wrap content-center items-center justify-between gap-2 text-left" aria-label={p.label}>
              <span className="flex items-center gap-1.5 text-sm font-medium">
                <ChevronDown className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[state=closed]:-rotate-90" aria-hidden />
                {p.label}
              </span>
              {stored ? (
                <span className="font-mono text-xs text-muted-foreground">connected · ····{stored.last4}</span>
              ) : (
                <span className="text-xs text-muted-foreground">not connected</span>
              )}
            </CollapsibleTrigger>
            <CollapsibleContent className="flex flex-col gap-3">

            <p className="text-xs text-muted-foreground">{p.unlocks}</p>

            {stored ? (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" disabled={isPending} onClick={() => handleTest(p.id)}>
                  Test key
                </Button>
                <Button size="sm" variant="ghost" disabled={isPending} onClick={() => handleRemove(p.id)}>
                  Remove
                </Button>
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <Label htmlFor={`key-${p.id}`} className="text-xs text-muted-foreground">
                  Paste your {p.label} API key
                </Label>
                <div className="flex flex-wrap gap-2">
                  <Input
                    id={`key-${p.id}`}
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="sk-…"
                    className="min-w-0 flex-1 font-mono"
                    value={drafts[p.id] ?? ""}
                    onChange={(e) => setDrafts((d) => ({ ...d, [p.id]: e.target.value }))}
                    disabled={isPending || !storageConfigured}
                  />
                  <Button
                    size="sm"
                    disabled={isPending || !storageConfigured || !(drafts[p.id] ?? "").trim()}
                    onClick={() => handleSave(p.id)}
                  >
                    {isPending ? "Checking…" : "Connect"}
                  </Button>
                </div>
                <a
                  href={p.consoleUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                >
                  Where to find your {p.label} key
                </a>
              </div>
            )}

            {res?.failure ? (
              <SaveProblemNotice problem={{ failure: res.failure, message: res.message }} />
            ) : res ? (
              <p role="status" className={`text-xs ${res.ok ? "text-muted-foreground" : "text-destructive"}`}>{res.message}</p>
            ) : null}
            </CollapsibleContent>
          </Collapsible>
        );
      })}

      <p className="text-xs text-muted-foreground">
        Your key is encrypted before it&apos;s stored and is never shown again — only the last four characters. Remove
        it any time; the extras switch off and everything else keeps working.
      </p>
    </div>
  );
}
