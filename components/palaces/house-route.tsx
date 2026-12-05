"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { removeRoute } from "@/app/(app)/library/palaces/palace-actions";
import { runSave, type SaveProblem } from "@/lib/client/run-save";
import { useOnline } from "@/lib/client/use-online";
import { learnedWords } from "@/lib/self-mastery/palaces/house-words";

export interface HouseRouteInfo {
  id: string;
  learnedAt: string | null;
  places: { name: string; room: string }[];
}

/**
 * A house route, read only: the house is the same for everyone and never changes, so its places can't be renamed, moved, added or removed. It can
 * still be removed while no palace uses it.
 */
export function HouseRoute({ route }: { route: HouseRouteInfo }) {
  const router = useRouter();
  const online = useOnline();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [words, setWords] = useState<string | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);

  async function remove() {
    setBusy(true);
    setWords(null);
    setProblem(null);
    const out = await runSave(() => removeRoute(route.id), { messages: { timeout: "ULM didn't answer in time. The route may not have been removed. Check, then try again." } });
    setBusy(false);
    setConfirm(false);
    if (!out.ok) return setProblem({ failure: out.failure, message: out.message });
    if (!out.value.ok) return setWords(out.value.message);
    router.push("/library/palaces");
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-6" data-testid="house-route">
      <p className="text-sm text-muted-foreground">
        {route.learnedAt ? `Learned on ${learnedWords(route.learnedAt)}.` : "Not learned yet. Take the tour before you build palaces on it."} The house&apos;s places
        never change, so this route can&apos;t be edited.
      </p>
      <ol className="flex flex-col gap-1 pl-6 text-sm [list-style:decimal]" data-testid="house-route-places">
        {route.places.map((p, i) => (
          <li key={i}>
            {p.name} <span className="text-xs text-muted-foreground">· {p.room}</span>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-3">
        <Button asChild>
          <Link href="/library/palaces/house/tour">{route.learnedAt ? "Take the tour again" : "Learn the house"}</Link>
        </Button>
        {confirm ? (
          <span className="flex flex-wrap items-center gap-2 text-sm">
            Remove this route?
            <Button type="button" variant="destructive" size="sm" disabled={busy || !online} onClick={remove}>
              {busy ? "Removing…" : "Yes, remove"}
            </Button>
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setConfirm(false)}>
              Keep it
            </Button>
          </span>
        ) : (
          <Button type="button" variant="ghost" onClick={() => setConfirm(true)}>
            Remove route
          </Button>
        )}
        {words ? (
          <span role="alert" className="text-xs text-destructive">
            {words}
          </span>
        ) : null}
        {problem ? <SaveProblemNotice problem={problem} /> : null}
      </div>
    </div>
  );
}
