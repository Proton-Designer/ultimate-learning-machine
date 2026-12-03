"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { getOfflinePack } from "@/app/(app)/settings/offline-actions";
import { runSave, type SaveProblem } from "@/lib/client/run-save";
import { offlineSupported, readPack, removePack, savePack } from "@/lib/offline/browser";

export const OFFLINE_ABOUT = "Keeps up to 24 ideas, 20 stories, the text of your 10 newest podcast parts and 20 due cards with their answers in this browser. With no internet, open ULM in this browser to use them.";
export const OFFLINE_LIMITS = "Practice without internet isn't saved and doesn't change your reviews. Anyone who can use this browser can read what is kept; signing out removes it.";
export const OFFLINE_CANNOT = "This browser can't keep things for use without internet.";
const FAILED = "Couldn't download it. Nothing was changed. Try again.";

type Kept = { madeAt: string; ideas: number; stories: number; podcasts: number; cards: number } | null;

export function OfflineSettings({ userId }: { userId: string }) {
  /** undefined: the browser has not been asked yet. */
  const [kept, setKept] = useState<Kept | undefined>(undefined);
  const [supported, setSupported] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<SaveProblem | null>(null);

  useEffect(() => {
    const can = offlineSupported();
    // only the browser knows: the server render cannot
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSupported(can);
    if (!can) return;
    readPack().then(
      (p) => setKept(p && p.owner === userId ? { madeAt: p.madeAt, ideas: p.ideas.length, stories: p.stories.length, podcasts: p.podcasts?.length ?? 0, cards: p.cards.length } : null),
      () => setKept(null),
    );
  }, [userId]);

  async function download() {
    setBusy(true);
    setProblem(null);
    const out = await runSave(
      async () => {
        const pack = await getOfflinePack();
        await savePack(pack);
        return pack;
      },
      { timeoutMs: 30_000, failedMessage: FAILED, messages: { timeout: FAILED, unreachable: FAILED } },
    );
    setBusy(false);
    if (out.ok) setKept({ madeAt: out.value.madeAt, ideas: out.value.ideas.length, stories: out.value.stories.length, podcasts: out.value.podcasts?.length ?? 0, cards: out.value.cards.length });
    else setProblem({ failure: out.failure, message: out.message });
  }
  async function remove() {
    setBusy(true);
    setProblem(null);
    const done = await removePack();
    setBusy(false);
    if (done) setKept(null);
    else setProblem({ failure: "failed", message: "Couldn't remove it. Try again." });
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      {supported === false ? (
        <p className="text-sm text-muted-foreground">{OFFLINE_CANNOT}</p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{OFFLINE_ABOUT}</p>
          <p className="text-sm text-muted-foreground">{OFFLINE_LIMITS}</p>
          {kept ? (
            <p className="text-sm" data-testid="offline-kept">
              Kept now: {kept.ideas} ideas, {kept.stories} stories, {kept.podcasts} podcast parts, {kept.cards} cards, from {new Date(kept.madeAt).toLocaleString()}.
            </p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="min-h-11" disabled={busy || supported === null} onClick={download}>
              {busy ? "Working…" : kept ? "Download again" : "Download"}
            </Button>
            {kept ? (
              <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={remove}>
                Remove
              </Button>
            ) : null}
          </div>
          {problem ? <SaveProblemNotice problem={problem} /> : null}
        </>
      )}
    </div>
  );
}
