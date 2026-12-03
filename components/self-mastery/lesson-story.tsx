"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { makeLessonStory, removeLessonStory } from "@/app/(app)/library/[bookId]/story-actions";
import { SLOW_SAVE_TIMEOUT_MS, runSave, type SaveProblem } from "@/lib/client/run-save";
import { useOnline } from "@/lib/client/use-online";
import type { Story } from "@/lib/self-mastery/stories/store";
import type { StoryBlocker, StoryResult } from "@/lib/self-mastery/stories/story";

export const BLOCKER_WORDS: Record<StoryBlocker, string> = {
  not_set_up: "Stories aren't set up on this server yet. Nothing was sent.",
  no_lesson: "This lesson isn't available any more. Nothing was sent.",
  no_key: "Making a story needs your own AI key. You can add one in Settings. Nothing was sent.",
};
export const NO_ANSWER = "ULM didn't answer in time, so we can't tell whether a story was made. Reload the page to see.";
export const resultWords = (r: StoryResult): string | null => (r.status === "made" ? null : r.status === "blocked" ? BLOCKER_WORDS[r.blocker] : r.message);

/** The story's own paragraphs, as plain text. */
export function StoryText({ text }: { text: string }) {
  return (
    <div className="flex flex-col gap-2 text-sm text-foreground [overflow-wrap:anywhere]" data-testid="story-text">
      {text.split(/\n+/).map((paragraph, i) => (
        <p key={i}>{paragraph}</p>
      ))}
    </div>
  );
}

/** A lesson's "Story": the saved one (read it here, listen on the Stories page), or the button that asks the person's own AI for one. It never asks by itself. */
export function LessonStory({ lessonId, lessonTitle, initial }: { lessonId: string; lessonTitle: string; initial: Story | null }) {
  const online = useOnline();
  const [story, setStory] = useState(initial);
  const [busy, setBusy] = useState<"making" | "removing" | null>(null);
  const [words, setWords] = useState<string | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);

  const begin = (what: "making" | "removing") => {
    setBusy(what);
    setWords(null);
    setProblem(null);
  };

  async function make() {
    begin("making");
    const out = await runSave(() => makeLessonStory(lessonId), { timeoutMs: SLOW_SAVE_TIMEOUT_MS, failedMessage: NO_ANSWER, messages: { timeout: NO_ANSWER, unreachable: NO_ANSWER } });
    setBusy(null);
    if (!out.ok) setProblem({ failure: out.failure, message: out.message });
    else if (out.value.status === "made") setStory(out.value.story);
    else setWords(resultWords(out.value));
  }

  async function remove() {
    begin("removing");
    const out = await runSave(async () => {
      const r = await removeLessonStory(lessonId);
      if (!r.ok) throw new Error("not removed");
      return r;
    }, { failedMessage: "Couldn't remove it. Try again." });
    setBusy(null);
    if (!out.ok) setProblem({ failure: out.failure, message: out.message });
    else setStory(null);
  }

  const makeButton = (label: string, name: string) => (
    <Button type="button" variant="outline" className="min-h-11" disabled={!online || busy !== null} aria-label={`${name}: ${lessonTitle}`} onClick={() => void make()}>
      {busy === "making" ? "Writing the story…" : label}
    </Button>
  );

  return (
    <div className="flex min-w-0 flex-col items-start gap-2" data-testid="lesson-story">
      <p className="text-xs font-medium text-muted-foreground">Story</p>
      {story ? (
        <>
          <details className="w-full min-w-0">
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-medium [overflow-wrap:anywhere]">{story.title}</summary>
            <StoryText text={story.story} />
          </details>
          <p className="text-xs text-muted-foreground">Made by your AI. The story is invented and can be wrong.</p>
          <div className="flex flex-wrap items-center gap-2">
            <Link href={`/library/stories#story-${lessonId}`} className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">
              Listen in Stories
            </Link>
            {makeButton("Make again", "Make the story again")}
            <Button type="button" variant="ghost" className="min-h-11" disabled={busy !== null} aria-label={`Remove the story: ${lessonTitle}`} onClick={() => void remove()}>
              {busy === "removing" ? "Removing…" : "Remove"}
            </Button>
          </div>
        </>
      ) : (
        <>
          {makeButton("Make a story", "Make a story")}
          <p className="text-xs text-muted-foreground">One request with your own AI key. It sends this lesson only. Listening is free: your browser reads it.</p>
        </>
      )}
      {online ? null : <p className="text-sm text-muted-foreground">You are offline. Making a story needs a connection.</p>}
      <p aria-live="polite" className="text-sm [overflow-wrap:anywhere] empty:hidden" data-testid="lesson-story-result">
        {words}
      </p>
      {problem ? <SaveProblemNotice problem={problem} /> : null}
    </div>
  );
}
