"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { makeLessonAngle, removeLessonAngle } from "@/app/(app)/library/[bookId]/angle-actions";
import { SLOW_SAVE_TIMEOUT_MS, runSave, type SaveProblem } from "@/lib/client/run-save";
import { useOnline } from "@/lib/client/use-online";
import { FULL_PARTS, KINDS, KIND_LABEL, PART_LABEL, wordsOf, type Angle, type Kind } from "@/lib/self-mastery/angles/kinds";
import type { Blocker } from "@/lib/self-mastery/angles/make";
import type { Saved } from "@/lib/self-mastery/angles/store";
import { readingTime } from "@/lib/self-mastery/reading-time";

export type LessonAnglesState = { saved: Saved; hasAbout: boolean } | "not_set_up" | "failed" | null;

export const NOT_SET_UP = "More on this idea isn't set up on this server yet.";
export const LOAD_FAILED = "What was written about this idea couldn't be loaded just now. Reload to try again.";
export const NO_ANSWER = "ULM didn't answer in time, so we can't tell whether anything was written. Reload the page to see.";
export const AI_NOTE = "Written by your AI. It can be wrong, and an example in it may be invented.";
export const sentWords = (hasAbout: boolean) =>
  `Each button is one request with your own AI key. It sends this lesson${hasAbout ? " and what you wrote under About you" : ""}.`;
export const BLOCKER_WORDS: Record<Blocker, string> = {
  not_set_up: `${NOT_SET_UP} Nothing was sent.`,
  no_lesson: "This lesson isn't available any more. Nothing was sent.",
  no_key: "This needs your own AI key. You can add one in Settings. Nothing was sent.",
};

const Paragraphs = ({ text }: { text: string }) => (
  <>
    {text.split(/\n+/).map((paragraph, i) => (
      <p key={i}>{paragraph}</p>
    ))}
  </>
);

function AngleText({ angle }: { angle: Angle }) {
  return (
    <div className="flex flex-col gap-2 text-sm text-foreground [overflow-wrap:anywhere]" data-testid={`angle-${angle.kind}`}>
      <p className="text-xs text-muted-foreground">
        {wordsOf(angle)} words, {readingTime(wordsOf(angle))}
      </p>
      {angle.kind === "full" ? (
        FULL_PARTS.map((part) => (
          <section key={part} className="flex flex-col gap-2">
            <h4 className="text-xs font-medium text-muted-foreground">{PART_LABEL[part]}</h4>
            <Paragraphs text={angle.parts[part]} />
          </section>
        ))
      ) : (
        <Paragraphs text={angle.text} />
      )}
    </div>
  );
}

function Menu({ lessonId, lessonTitle, initial, hasAbout }: { lessonId: string; lessonTitle: string; initial: Saved; hasAbout: boolean }) {
  const online = useOnline();
  const [saved, setSaved] = useState(initial);
  const [busy, setBusy] = useState<{ kind: Kind; what: "writing" | "removing" } | null>(null);
  // what went wrong, kept under the button it belongs to until THAT button is pressed again: pressing another one must not take it away unread
  const [said, setSaid] = useState<Partial<Record<Kind, { words: string; settings: boolean }>>>({});
  const [problems, setProblems] = useState<Partial<Record<Kind, SaveProblem>>>({});

  const begin = (kind: Kind, what: "writing" | "removing") => {
    setBusy({ kind, what });
    setSaid((s) => ({ ...s, [kind]: undefined }));
    setProblems((s) => ({ ...s, [kind]: undefined }));
  };
  const fail = (kind: Kind, problem: SaveProblem) => setProblems((s) => ({ ...s, [kind]: problem }));

  async function write(kind: Kind) {
    begin(kind, "writing");
    const out = await runSave(() => makeLessonAngle(lessonId, kind), { timeoutMs: SLOW_SAVE_TIMEOUT_MS, failedMessage: NO_ANSWER, messages: { timeout: NO_ANSWER, unreachable: NO_ANSWER } });
    setBusy(null);
    if (!out.ok) return fail(kind, { failure: out.failure, message: out.message });
    const r = out.value;
    if (r.status === "made") setSaved((s) => ({ ...s, [kind]: r.angle }));
    else setSaid((s) => ({ ...s, [kind]: { words: r.status === "blocked" ? BLOCKER_WORDS[r.blocker] : r.message, settings: r.status === "blocked" && r.blocker === "no_key" } }));
  }

  async function remove(kind: Kind) {
    begin(kind, "removing");
    const out = await runSave(async () => {
      const r = await removeLessonAngle(lessonId, kind);
      if (!r.ok) throw new Error("not removed");
      return r;
    }, { failedMessage: "Couldn't remove it. Try again." });
    setBusy(null);
    if (!out.ok) return fail(kind, { failure: out.failure, message: out.message });
    setSaved((s) => Object.fromEntries(Object.entries(s).filter(([k]) => k !== kind)));
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <p className="text-xs text-muted-foreground">{sentWords(hasAbout)}</p>
      {KINDS.map((kind) => {
        const angle = saved[kind];
        const writing = busy?.kind === kind && busy.what === "writing";
        return (
          <div key={kind} className="flex min-w-0 flex-col items-start gap-2">
            {angle ? (
              <>
                <p className="text-sm font-medium">{KIND_LABEL[kind]}</p>
                <AngleText angle={angle} />
                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" className="min-h-11" disabled={!online || busy !== null} aria-label={`Write again: ${KIND_LABEL[kind]}, ${lessonTitle}`} onClick={() => void write(kind)}>
                    {writing ? "Writing…" : "Write again"}
                  </Button>
                  <Button type="button" variant="ghost" className="min-h-11" disabled={busy !== null} aria-label={`Remove: ${KIND_LABEL[kind]}, ${lessonTitle}`} onClick={() => void remove(kind)}>
                    {busy?.kind === kind && busy.what === "removing" ? "Removing…" : "Remove"}
                  </Button>
                </div>
              </>
            ) : (
              <Button type="button" variant="outline" className="min-h-11" disabled={!online || busy !== null} aria-label={`${KIND_LABEL[kind]}: ${lessonTitle}`} onClick={() => void write(kind)}>
                {writing ? "Writing…" : KIND_LABEL[kind]}
              </Button>
            )}
            <p aria-live="polite" className="text-sm [overflow-wrap:anywhere] empty:hidden" data-testid={`angle-said-${kind}`}>
              {said[kind]?.words}
            </p>
            {problems[kind] ? <SaveProblemNotice problem={problems[kind]} /> : null}
            {said[kind]?.settings ? (
              <Link href="/settings" className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">
                Open settings
              </Link>
            ) : null}
          </div>
        );
      })}
      <p className="text-xs text-muted-foreground">{AI_NOTE}</p>
      {online ? null : <p className="text-sm text-muted-foreground">You are offline. Writing needs a connection.</p>}
    </div>
  );
}

/** A lesson's "More on this idea": what was written before, and a button for each kind. Nothing is asked of the AI without a press. */
export function LessonAngles({ lessonId, lessonTitle, state }: { lessonId: string; lessonTitle: string; state: Exclude<LessonAnglesState, null> }) {
  return (
    <details className="w-full min-w-0" data-testid="lesson-angles">
      <summary className="min-h-11 cursor-pointer py-3 text-sm font-medium">More on this idea</summary>
      {state === "not_set_up" ? (
        <p className="text-sm text-muted-foreground">{NOT_SET_UP}</p>
      ) : state === "failed" ? (
        <p className="text-sm text-muted-foreground">{LOAD_FAILED}</p>
      ) : (
        <Menu lessonId={lessonId} lessonTitle={lessonTitle} initial={state.saved} hasAbout={state.hasAbout} />
      )}
    </details>
  );
}
