"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { draftPictures } from "@/app/(app)/library/palaces/palace-actions";
import { runSave, type SaveProblem } from "@/lib/client/run-save";
import { useOnline } from "@/lib/client/use-online";
import type { DraftBlocker } from "@/lib/self-mastery/palaces/draft-images";

const MAX_PER_PRESS = 25;
export const BLOCKER_WORDS: Record<DraftBlocker, string> = {
  not_found: "This palace isn't there any more. Nothing was sent.",
  nothing_to_draft: "Every placed item already has a picture. Nothing was sent.",
  no_key: "Drafting pictures needs your own AI key. You can add one in Settings. Nothing was sent.",
};
const NO_ANSWER = "ULM didn't answer in time, so we can't tell whether pictures were drafted. Reload the page to see.";

/**
 * One button: the person's own AI drafts a picture for each placed item that has none (up to 25 per press). Pictures already there are kept.
 * The words say what is sent before the press.
 */
export function DraftPictures({ palaceId, empty }: { palaceId: string; empty: number }) {
  const router = useRouter();
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ words: string; settings?: boolean; done?: boolean } | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  if (empty === 0 && !said) return null;

  async function draft() {
    setBusy(true);
    setSaid(null);
    setProblem(null);
    const out = await runSave(() => draftPictures(palaceId), { messages: { timeout: NO_ANSWER } });
    setBusy(false);
    if (!out.ok) return setProblem({ failure: out.failure, message: out.message });
    const r = out.value;
    if (r.status === "drafted") {
      setSaid({ words: `${r.count} ${r.count === 1 ? "picture" : "pictures"} drafted.${r.left > 0 ? ` ${r.left} still without one: press again.` : ""} Change any that don't stick.`, done: true });
      router.refresh();
    } else if (r.status === "blocked") setSaid({ words: BLOCKER_WORDS[r.blocker], settings: r.blocker === "no_key" });
    else setSaid({ words: r.message });
  }

  return (
    <section className="flex flex-col gap-2 rounded-2xl border border-border/40 bg-card p-4" aria-label="Draft pictures" data-testid="draft-pictures">
      <p className="text-sm">
        {empty > 0 ? `${empty} ${empty === 1 ? "item has" : "items have"} no picture yet.` : "Every placed item has a picture."} Your own pictures stick best; a draft is a
        start.
      </p>
      <p className="text-xs text-muted-foreground">
        One request with your own AI key. It sends the places and items without a picture{empty > MAX_PER_PRESS ? ` (the first ${MAX_PER_PRESS})` : ""}, and nothing else.
      </p>
      <Button type="button" size="sm" variant="outline" className="w-fit" disabled={busy || !online || empty === 0} onClick={draft}>
        <Sparkles aria-hidden />
        {busy ? "Drafting…" : "Draft pictures with AI"}
      </Button>
      {said ? (
        <p role={said.done ? "status" : "alert"} className={said.done ? "text-xs text-muted-foreground" : "text-xs text-destructive"}>
          {said.words}
          {said.settings ? (
            <>
              {" "}
              <Link href="/settings" className="underline underline-offset-4">
                Settings
              </Link>
            </>
          ) : null}
        </p>
      ) : null}
      {problem ? <SaveProblemNotice problem={problem} /> : null}
    </section>
  );
}
