"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Mic, Sprout } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { useDictation } from "@/components/shared/use-dictation";
import { addLifeLesson, makeLifeLessonDraft } from "@/app/(app)/library/life-lesson-actions";
import { appendSpoken, FINISHING_WORDS, fullWords, LISTENING_WORDS, PROBLEM_WORDS, SPEECH_PRIVACY } from "@/lib/client/speech";
import { SLOW_SAVE_TIMEOUT_MS, runSave, type SaveProblem } from "@/lib/client/run-save";
import { CARD_LABEL, NO_KEY_WORDS, STORY_MAX_CHARS, STORY_MIN_CHARS, type LifeLessonDraft } from "@/lib/self-mastery/life-lessons/shape";
import { cn } from "@/lib/utils";

export const MAKE_NO_ANSWER = "ULM didn't answer in time. Nothing was added. Try again.";
export const SAVE_NO_ANSWER = "ULM didn't answer in time, so we can't tell whether your lesson was added. Close this and check your library before adding it again.";

/** "Say it instead": the browser's own speech recognition puts the words after what is in the box. Nothing at all where the browser can't. */
function SayItInstead({ value, onChange, stop }: { value: string; onChange: (next: string) => void; stop: boolean }) {
  const held = useRef(value);
  useEffect(() => {
    held.current = value;
  }, [value]);
  const [left, setLeft] = useState<string | null>(null);
  const { supported, state, problem, toggle } = useDictation((phrase) => {
    const next = appendSpoken(held.current, phrase, STORY_MAX_CHARS);
    if (next === null) {
      setLeft(phrase);
      return false;
    }
    held.current = next;
    onChange(next);
    return true;
  }, stop);
  if (!supported) return null;
  const words = state === "listening" ? LISTENING_WORDS : state === "finishing" ? FINISHING_WORDS : left !== null ? fullWords(STORY_MAX_CHARS, left) : problem ? PROBLEM_WORDS[problem] : "";
  return (
    <div className="flex flex-col items-start gap-1" data-testid="life-say-it">
      <button
        type="button"
        aria-pressed={state !== "off"}
        disabled={stop || state === "finishing"}
        onClick={() => {
          setLeft(null);
          toggle();
        }}
        className={cn(
          "inline-flex min-h-11 items-center gap-2 rounded-xl border border-input px-4 text-sm disabled:opacity-50",
          state === "off" ? "text-muted-foreground hover:text-foreground" : "bg-destructive/10 text-destructive",
        )}
      >
        <Mic className="size-4" aria-hidden />
        {state === "off" ? "Say it instead" : state === "listening" ? "Stop listening" : "Finishing…"}
      </button>
      <p className="text-xs text-muted-foreground">{SPEECH_PRIVACY}</p>
      <p role="status" className="text-sm empty:hidden">
        {words}
      </p>
    </div>
  );
}

function Preview({ draft }: { draft: LifeLessonDraft }) {
  return (
    <div className="flex flex-col gap-3" data-testid="life-preview">
      <div className="flex flex-col gap-2 rounded-2xl bg-muted/40 p-4">
        <p className="text-base font-semibold [overflow-wrap:anywhere]">{draft.title}</p>
        <p className="text-sm [overflow-wrap:anywhere]">{draft.idea}</p>
        <dl className="flex flex-col gap-1.5 text-sm text-muted-foreground [overflow-wrap:anywhere]">
          <div>
            <dt className="inline font-medium text-foreground">Why it works: </dt>
            <dd className="inline">{draft.whyItWorks}</dd>
          </div>
          <div>
            <dt className="inline font-medium text-foreground">How to use it: </dt>
            <dd className="inline">{draft.howToUse}</dd>
          </div>
          <div>
            <dt className="inline font-medium text-foreground">From your story: </dt>
            <dd className="inline">{draft.example}</dd>
          </div>
        </dl>
      </div>
      <ul className="flex flex-col gap-2" aria-label="Your new cards">
        {draft.cards.map((c) => (
          <li key={c.kind} className="flex flex-col gap-1 rounded-2xl bg-card p-3 ring-1 ring-border" data-testid="life-card">
            <span className="text-[0.7rem] font-semibold uppercase tracking-widest text-primary">{CARD_LABEL[c.kind]}</span>
            <span className="text-sm [overflow-wrap:anywhere]">{c.prompt}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

type Step = "write" | "preview" | "saved";

/**
 * "My lesson" on the Library page: the person tells (or says) what happened and what they learned; their own AI writes one lesson and three cards
 * (Recall, Why, Scenario). They see them first; "Add to my review" saves them into their "My life lessons" book as new cards. The AI is asked only on a
 * press; nothing is written before "Add to my review".
 */
export function LifeLessonDialog({ triggerClassName }: { triggerClassName?: string }) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<Step>("write");
  const [story, setStory] = useState("");
  const [draft, setDraft] = useState<LifeLessonDraft | null>(null);
  const [busy, setBusy] = useState<"making" | "saving" | null>(null);
  const [words, setWords] = useState<string | null>(null);
  const [noKey, setNoKey] = useState(false);
  const [problem, setProblem] = useState<SaveProblem | null>(null);

  const clearNotes = () => {
    setWords(null);
    setNoKey(false);
    setProblem(null);
  };

  function changeOpen(next: boolean) {
    if (busy) return;
    setOpen(next);
    if (!next) {
      // what was written stays until it is added, so a closed dialog loses nothing
      clearNotes();
      if (step === "saved") {
        setStory("");
        setDraft(null);
        setStep("write");
      }
    }
  }

  async function make() {
    clearNotes();
    if (story.trim().length < STORY_MIN_CHARS) {
      setWords(`Tell a little more: at least ${STORY_MIN_CHARS} characters.`);
      return;
    }
    setBusy("making");
    const out = await runSave(() => makeLifeLessonDraft(story), { timeoutMs: SLOW_SAVE_TIMEOUT_MS, failedMessage: MAKE_NO_ANSWER, messages: { timeout: MAKE_NO_ANSWER } });
    setBusy(null);
    if (!out.ok) return setProblem({ failure: out.failure, message: out.message });
    const r = out.value;
    if (r.status === "drafted") {
      setDraft(r.draft);
      setStep("preview");
    } else if (r.status === "no_key") setNoKey(true);
    else setWords(r.message);
  }

  async function add() {
    if (!draft) return;
    clearNotes();
    setBusy("saving");
    const out = await runSave(() => addLifeLesson(story, draft), { failedMessage: SAVE_NO_ANSWER, messages: { timeout: SAVE_NO_ANSWER } });
    setBusy(null);
    if (!out.ok) return setProblem({ failure: out.failure, message: out.message });
    if (out.value.status === "saved") setStep("saved");
    else setWords(out.value.message);
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <button type="button" title="Turn something you lived into cards" className={triggerClassName} data-testid="life-lesson-trigger">
          <Sprout className="size-[22px] text-primary" aria-hidden />
          My lesson
          <span className="sr-only">: Turn something you lived into cards</span>
        </button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{step === "saved" ? "Added to your review" : "Lesson from my life"}</DialogTitle>
          <DialogDescription>
            {step === "write"
              ? "Explain it in your own words. Your AI makes the lesson and three cards."
              : step === "preview"
                ? "Here's your lesson and its cards. Add them, or try again."
                : "Three new cards are in your review. The lesson is in “My life lessons” in your library."}
          </DialogDescription>
        </DialogHeader>

        {step === "write" ? (
          <div className="flex flex-col gap-3">
            <label htmlFor="life-story" className="text-sm font-medium">
              What happened, and what did you learn?
            </label>
            <textarea
              id="life-story"
              value={story}
              onChange={(e) => setStory(e.target.value)}
              maxLength={STORY_MAX_CHARS}
              rows={7}
              disabled={busy !== null}
              placeholder="Last week I agreed to a deadline before checking my calendar…"
              className="min-h-36 w-full rounded-2xl border border-input bg-transparent p-3 text-base outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              data-testid="life-story"
            />
            <SayItInstead value={story} onChange={setStory} stop={busy !== null} />
          </div>
        ) : null}

        {step === "preview" && draft ? <Preview draft={draft} /> : null}

        <div aria-live="polite" className="flex flex-col gap-1 empty:hidden">
          {noKey ? (
            <p className="text-sm" data-testid="life-no-key">
              {NO_KEY_WORDS}{" "}
              <Link href="/settings" className="underline underline-offset-4">
                Open Settings
              </Link>
            </p>
          ) : null}
          {words ? (
            <p className="text-sm text-destructive" role="alert" data-testid="life-words">
              {words}
            </p>
          ) : null}
          {problem ? <SaveProblemNotice problem={problem} className="text-sm" /> : null}
        </div>

        <DialogFooter>
          {step === "write" ? (
            <Button type="button" className="min-h-11" disabled={busy !== null || story.trim() === ""} onClick={() => void make()} data-testid="life-make">
              {busy === "making" ? "Making your cards…" : "Make my cards"}
            </Button>
          ) : null}
          {step === "preview" ? (
            <>
              <Button type="button" variant="ghost" className="min-h-11" disabled={busy !== null} onClick={() => {
                  clearNotes();
                  setStep("write");
                }}>
                Change my story
              </Button>
              <Button type="button" variant="outline" className="min-h-11" disabled={busy !== null} onClick={() => void make()} data-testid="life-retry">
                {busy === "making" ? "Making your cards…" : "Try again"}
              </Button>
              <Button type="button" className="min-h-11" disabled={busy !== null} onClick={() => void add()} data-testid="life-add">
                {busy === "saving" ? "Adding…" : "Add to my review"}
              </Button>
            </>
          ) : null}
          {step === "saved" ? (
            <Button type="button" className="min-h-11" onClick={() => changeOpen(false)}>
              Done
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
