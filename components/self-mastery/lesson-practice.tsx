"use client";

import { useEffect, useRef, useState } from "react";
import { MessagesSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { SpeakAnswer } from "@/components/shared/speak-answer";
import { practiceFeedback, practiceTurn } from "@/app/(app)/library/[bookId]/practice-actions";
import { SLOW_SAVE_TIMEOUT_MS, runSave, type SaveOutcome, type SaveProblem } from "@/lib/client/run-save";
import { useOnline } from "@/lib/client/use-online";
import { COST_WORDS, KEPT_WORDS, PLAYING_WORDS, SAY_MAX, SITUATIONS, SITUATION_MAX, TURNS_MAX, type FeedbackResult, type Line, type Point } from "@/lib/self-mastery/practice/rules";

export const NO_ANSWER = "ULM didn't answer in time, so there is nothing to show. What you wrote is still here.";
export const CLOSE_WORDS = "Close and lose this practice? Nothing of it is saved.";
const WATCH = { timeoutMs: SLOW_SAVE_TIMEOUT_MS, failedMessage: NO_ANSWER, messages: { timeout: NO_ANSWER, unreachable: NO_ANSWER } };
const FIELD = "w-full rounded-md border border-input bg-transparent px-3 py-2 text-base";

type Feedback = Extract<FeedbackResult, { status: "feedback" }>;

function Points({ title, points, none }: { title: string; points: Point[]; none: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h4 className="text-sm font-semibold">{title}</h4>
      {points.length === 0 ? <p className="text-sm text-muted-foreground">{none}</p> : null}
      {points.map((p, i) => (
        <div key={i} className="flex flex-col gap-0.5">
          <p className="text-sm">{p.point}</p>
          {p.quote ? <p className="border-l-2 border-border pl-2 text-xs text-muted-foreground">You wrote: “{p.quote}”</p> : null}
        </div>
      ))}
    </div>
  );
}

/** "Practice this": the person's own AI plays the other side. The conversation lives only here. */
export function LessonPractice({ lessonId, lessonTitle }: { lessonId: string; lessonTitle: string }) {
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [situation, setSituation] = useState("");
  const [started, setStarted] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [say, setSay] = useState("");
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [busy, setBusy] = useState<"turn" | "feedback" | null>(null);
  const [said, setSaid] = useState("");
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [asking, setAsking] = useState(false);
  /** A reply that arrives after the practice was closed is dropped. */
  const round = useRef(0);

  const turns = lines.filter((l) => l.who === "you").length;
  const wanted = situation.trim();
  const spoken = say.trim();
  const tooLong = say.trim().length - SAY_MAX;
  const holds = lines.length > 0 || spoken !== "" || feedback !== null || busy !== null;

  useEffect(() => {
    if (!open || !holds) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [open, holds]);

  function drop() {
    round.current++;
    setOpen(false);
    setSituation("");
    setStarted(false);
    setLines([]);
    setSay("");
    setFeedback(null);
    setBusy(null);
    setSaid("");
    setProblem(null);
    setAsking(false);
  }

  async function send<T>(kind: "turn" | "feedback", call: () => Promise<SaveOutcome<T>>, done: (value: T) => void) {
    const mine = round.current;
    setBusy(kind);
    setSaid("");
    setProblem(null);
    const out = await call();
    if (mine !== round.current) return;
    setBusy(null);
    if (!out.ok) return setProblem({ failure: out.failure, message: out.message });
    done(out.value);
  }

  function takeTurn() {
    const next: Line[] = [...lines, { who: "you", text: spoken }];
    void send("turn", () => runSave(() => practiceTurn(lessonId, wanted, next), WATCH), (r) => {
      if (r.status !== "said") return setSaid(r.message);
      setLines([...next, { who: "them", text: r.reply }]);
      setSay("");
    });
  }

  const finish = () => void send("feedback", () => runSave(() => practiceFeedback(lessonId, wanted, lines), WATCH), (r) => (r.status === "feedback" ? setFeedback(r) : setSaid(r.message)));

  return (
    <>
      <Button type="button" variant="outline" size="sm" className="min-h-11 gap-1.5 self-start" onClick={() => setOpen(true)}>
        <MessagesSquare className="size-4" aria-hidden="true" />
        Practice this
      </Button>
      <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : holds ? setAsking(true) : drop())}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] grid-cols-[minmax(0,1fr)] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Practice: {lessonTitle}</DialogTitle>
            <DialogDescription>{PLAYING_WORDS}</DialogDescription>
          </DialogHeader>
          {asking ? (
            <div role="alertdialog" aria-label="Close the practice" className="flex flex-col gap-2 rounded-md border border-border p-3">
              <p className="text-sm">{CLOSE_WORDS}</p>
              <Button type="button" className="min-h-11" autoFocus onClick={() => setAsking(false)}>
                Keep practising
              </Button>
              <Button type="button" variant="outline" className="min-h-11" onClick={drop}>
                Close and lose it
              </Button>
            </div>
          ) : null}
          {!started ? (
            <form
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (wanted.length >= 3 && wanted.length <= SITUATION_MAX) setStarted(true);
              }}
            >
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Ready situations">
                {SITUATIONS.map(([label, text]) => (
                  <Button key={label} type="button" size="sm" variant={situation === text ? "default" : "outline"} aria-pressed={situation === text} className="min-h-11" onClick={() => setSituation(text)}>
                    {label}
                  </Button>
                ))}
              </div>
              <label htmlFor={`situation-${lessonId}`} className="text-sm font-medium">
                The situation (pick one above or write your own)
              </label>
              <textarea id={`situation-${lessonId}`} rows={3} value={situation} onChange={(e) => setSituation(e.target.value)} className={FIELD} />
              {wanted.length > SITUATION_MAX ? <p className="text-sm text-destructive">{wanted.length - SITUATION_MAX} characters too many. Shorten it.</p> : null}
              <p className="text-xs text-muted-foreground">
                {COST_WORDS} {KEPT_WORDS}
              </p>
              <Button type="submit" className="min-h-11" disabled={wanted.length < 3 || wanted.length > SITUATION_MAX}>
                Start
              </Button>
            </form>
          ) : (
            <div className="flex min-w-0 flex-col gap-3">
              <p className="text-xs text-muted-foreground">Situation: {wanted}</p>
              <ol className="flex flex-col gap-2 empty:hidden" aria-live="polite">
                {lines.map((l, i) => (
                  <li key={i} className={l.who === "you" ? "rounded-md bg-muted/40 p-2" : "rounded-md border border-border p-2"} data-testid="practice-line">
                    <p className="text-xs font-medium text-muted-foreground">{l.who === "you" ? "You" : "The other side (AI)"}</p>
                    <p className="whitespace-pre-wrap text-sm">{l.text}</p>
                  </li>
                ))}
              </ol>
              {feedback ? (
                <div className="flex flex-col gap-3 border-t border-border pt-3" data-testid="practice-feedback">
                  <Points title="What went well" points={feedback.well} none="Nothing is named." />
                  <Points title="What was missed" points={feedback.missed} none="Nothing is named." />
                  <div className="flex flex-col gap-0.5">
                    <h4 className="text-sm font-semibold">One thing to try</h4>
                    <p className="text-sm">{feedback.tryThis}</p>
                  </div>
                  {feedback.leftOut > 0 ? (
                    <p className="text-xs text-muted-foreground">
                      {feedback.leftOut === 1 ? "1 point quoted words you didn't write and is left out." : `${feedback.leftOut} points quoted words you didn't write and are left out.`}
                    </p>
                  ) : null}
                  <p className="text-xs text-muted-foreground">Written by your AI. It can be wrong.</p>
                </div>
              ) : (
                <>
                  {turns < TURNS_MAX ? (
                    <form
                      className="flex flex-col items-start gap-2"
                      onSubmit={(e) => {
                        e.preventDefault();
                        if (online && !busy && spoken && tooLong <= 0) takeTurn();
                      }}
                    >
                      <label htmlFor={`say-${lessonId}`} className="text-sm font-medium">
                        What you say (turn {turns + 1} of {TURNS_MAX})
                      </label>
                      <textarea id={`say-${lessonId}`} rows={3} value={say} onChange={(e) => setSay(e.target.value)} disabled={busy !== null} className={FIELD} />
                      {tooLong > 0 ? <p className="text-sm text-destructive">{tooLong} characters more than can be sent ({SAY_MAX}). Shorten it.</p> : null}
                      <SpeakAnswer value={say} onChange={setSay} max={SAY_MAX} stop={busy !== null || asking} />
                      <Button type="submit" className="min-h-11" disabled={!online || busy !== null || !spoken || tooLong > 0}>
                        {busy === "turn" ? "Waiting for the reply…" : "Send"}
                      </Button>
                    </form>
                  ) : (
                    <p className="text-sm">That was the last of the {TURNS_MAX} turns.</p>
                  )}
                  {turns > 0 ? (
                    <Button type="button" variant="outline" className="min-h-11" disabled={!online || busy !== null} onClick={finish}>
                      {busy === "feedback" ? "Waiting for the feedback…" : "End and get feedback"}
                    </Button>
                  ) : null}
                </>
              )}
              <p className="text-xs text-muted-foreground">{KEPT_WORDS}</p>
            </div>
          )}
          <p aria-live="polite" className="text-sm empty:hidden" data-testid="practice-said">
            {said}
          </p>
          {online ? null : <p className="text-sm text-muted-foreground">You are offline. Practising needs a connection.</p>}
          {problem ? <SaveProblemNotice problem={problem} /> : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
