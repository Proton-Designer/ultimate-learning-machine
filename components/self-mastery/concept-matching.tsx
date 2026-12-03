"use client";

import { useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { findMatchingIdeas, planConceptMatching, splitConcept } from "@/app/(app)/library/concepts/actions";
import { runSave, SLOW_SAVE_TIMEOUT_MS, type SaveProblem } from "@/lib/client/run-save";
import type { Blocker, MatchPlan, MatchResult } from "@/lib/self-mastery/concepts/run-matching";

export const BLOCKER_WORDS: Readonly<Record<Blocker, string>> = {
  not_set_up: "Finding matches isn't set up on this server yet.",
  one_book: "There is nothing to match until a second book is ready.",
  no_embeddings_key: "Finding matches needs your own OpenAI or Google key, to compare meanings. You can add one in Settings. Nothing was sent.",
  no_key: "Finding matches needs your own AI key for the model chosen in Settings. Nothing was sent.",
};

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What the person is told before anything starts. */
export function planWords(plan: Extract<MatchPlan, { ready: true }>): string {
  const meanings = plan.vectorRequests > 0 ? `${count(plan.vectorRequests, "request")} to compare meanings (${count(plan.lessonsWithoutVector, "idea")} not compared yet), then ` : "";
  return `This uses your own AI key and counts toward your monthly AI budget: ${meanings}up to ${count(plan.questionRequests, "question")} to your AI model. Only each idea's title and one sentence are sent.`;
}

/** What the person is told afterwards. Never claims more than happened. */
export function resultWords(r: MatchResult): string {
  if (r.status === "blocked") return BLOCKER_WORDS[r.blocker];
  const found = r.matched > 0 ? `${count(r.matched, "new match", "new matches")} from ${count(r.asked, "pair")} asked.` : r.asked > 0 ? `No new matches in the ${count(r.asked, "pair")} asked.` : "";
  if (r.status === "done") {
    const rest = r.more ? " There is more to check: press again to continue." : "";
    return `${found || "There were no close pairs left to ask about."}${rest}`;
  }
  const why = r.status === "limit" ? `Stopped at your spending limit. ${r.message ?? ""}` : `Couldn't finish. ${r.message ?? ""}`;
  return `${why.trim()} ${found ? `Kept: ${found}` : "No matches were added, so the map is unchanged."}`;
}

const NO_ANSWER = "ULM didn't answer, so we can't tell how far it got. Reload the page to see the map as it is now.";

const subscribe = (changed: () => void) => {
  window.addEventListener("online", changed);
  window.addEventListener("offline", changed);
  return () => {
    window.removeEventListener("online", changed);
    window.removeEventListener("offline", changed);
  };
};
const useOnline = () => useSyncExternalStore(subscribe, () => navigator.onLine, () => true);

type Phase = { at: "idle" } | { at: "planning" } | { at: "asking"; plan: Extract<MatchPlan, { ready: true }> } | { at: "running" };

/** The "Find matching ideas" button: it first says what it will use, and does nothing until the person says Start. */
export function ConceptMatching() {
  const online = useOnline();
  const [phase, setPhase] = useState<Phase>({ at: "idle" });
  const [words, setWords] = useState<string | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);

  async function look() {
    setWords(null);
    setProblem(null);
    setPhase({ at: "planning" });
    const out = await runSave(() => planConceptMatching(), { failedMessage: "Couldn't check what this would use. Nothing was sent." });
    if (!out.ok) {
      setPhase({ at: "idle" });
      setProblem({ failure: out.failure, message: out.message });
      return;
    }
    if (!out.value.ready) {
      setPhase({ at: "idle" });
      setWords(BLOCKER_WORDS[out.value.blocker]);
      return;
    }
    setPhase({ at: "asking", plan: out.value });
  }

  async function start() {
    setPhase({ at: "running" });
    const out = await runSave(() => findMatchingIdeas(), { timeoutMs: SLOW_SAVE_TIMEOUT_MS, failedMessage: NO_ANSWER, messages: { timeout: NO_ANSWER, unreachable: NO_ANSWER } });
    setPhase({ at: "idle" });
    if (!out.ok) setProblem({ failure: out.failure, message: out.message });
    else setWords(resultWords(out.value));
  }

  return (
    <div className="flex min-w-0 flex-col items-start gap-2" data-testid="concept-matching">
      {phase.at === "asking" ? (
        <div role="group" aria-label="Find matching ideas?" className="flex max-w-xl flex-col gap-2 rounded-xl border border-border/60 p-3">
          <p className="text-sm">{planWords(phase.plan)}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={!online} onClick={() => void start()}>
              Start
            </Button>
            <Button type="button" variant="outline" onClick={() => setPhase({ at: "idle" })}>
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        <Button type="button" variant="outline" disabled={!online || phase.at !== "idle"} onClick={() => void look()}>
          {phase.at === "planning" ? "Checking…" : phase.at === "running" ? "Looking for matches…" : "Find matching ideas"}
        </Button>
      )}
      {online ? null : <p className="text-sm text-muted-foreground">You are offline. The map stays as it is; finding matches needs a connection.</p>}
      <p aria-live="polite" className="break-words text-sm empty:hidden" data-testid="matching-result">
        {words}
      </p>
      {problem ? <SaveProblemNotice problem={problem} /> : null}
    </div>
  );
}

/** On an entry the AI joined: take it apart again, for good. */
export function SplitButton({ lessonIds, name }: { lessonIds: string[]; name: string }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  async function split() {
    setBusy(true);
    setProblem(null);
    const out = await runSave(async () => {
      const r = await splitConcept(lessonIds);
      if (!r.ok) throw new Error("not saved");
      return r;
    }, { failedMessage: "Couldn't save that. The ideas are still grouped. Try again." });
    setBusy(false);
    if (!out.ok) setProblem({ failure: out.failure, message: out.message });
  }
  return (
    <div className="flex flex-col items-start gap-2">
      <Button type="button" variant="outline" disabled={busy} aria-label={`Not the same idea: separate “${name}”`} onClick={() => void split()}>
        {busy ? "Separating…" : "Not the same idea"}
      </Button>
      {problem ? <SaveProblemNotice problem={problem} /> : null}
    </div>
  );
}
