"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { addStarterRoute } from "@/app/(app)/library/palaces/palace-actions";
import { runSave, type SaveProblem } from "@/lib/client/run-save";
import { useOnline } from "@/lib/client/use-online";
import { STARTERS, type StarterKind } from "@/lib/self-mastery/palaces/starters";

/** The starter routes the person doesn't have yet, each with one button that adds it. A second press can't add a second copy (the server keeps one). */
export function StarterRoutes({ missing }: { missing: StarterKind[] }) {
  const router = useRouter();
  const online = useOnline();
  const [busy, setBusy] = useState<StarterKind | null>(null);
  const [words, setWords] = useState<string | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  if (missing.length === 0) return null;

  async function add(kind: StarterKind) {
    setBusy(kind);
    setWords(null);
    setProblem(null);
    const out = await runSave(() => addStarterRoute(kind));
    setBusy(null);
    if (!out.ok) return setProblem({ failure: out.failure, message: out.message });
    if (!out.value.ok) return setWords(out.value.message);
    router.refresh();
  }

  return (
    <section className="flex flex-col gap-3" aria-labelledby="starter-routes" data-testid="starter-routes">
      <div>
        <h2 id="starter-routes" className="text-base font-medium">
          Starter routes
        </h2>
        <p className="text-sm text-muted-foreground">Places you already know, from the book. Add one to start right away; you can change it after.</p>
      </div>
      <ul className="grid gap-3 sm:grid-cols-2">
        {missing.map((kind) => (
          <li key={kind} className="flex flex-col gap-2 rounded-2xl border border-border/40 bg-card p-4">
            <span className="text-sm font-medium">
              {STARTERS[kind].name} <span className="font-normal text-muted-foreground">· {STARTERS[kind].places.length} places</span>
            </span>
            <span className="text-xs text-muted-foreground">{STARTERS[kind].blurb}</span>
            <span className="text-xs text-muted-foreground">{STARTERS[kind].places.join(", ")}</span>
            <Button type="button" size="sm" variant="outline" className="w-fit" disabled={busy !== null || !online} onClick={() => add(kind)}>
              <Plus aria-hidden />
              {busy === kind ? "Adding…" : `Add the ${STARTERS[kind].name}`}
            </Button>
          </li>
        ))}
      </ul>
      {words ? (
        <p role="alert" className="text-xs text-destructive">
          {words}
        </p>
      ) : null}
      {problem ? <SaveProblemNotice problem={problem} /> : null}
    </section>
  );
}
