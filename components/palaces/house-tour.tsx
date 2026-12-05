"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Check, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { HouseView } from "@/components/palaces/house-view";
import { learnHouse } from "@/app/(app)/library/palaces/palace-actions";
import { runSave, type SaveProblem } from "@/lib/client/run-save";
import { useOnline } from "@/lib/client/use-online";
import { CURRENT_HOUSE, placeNames, type HouseCard } from "@/lib/self-mastery/palaces/house";
import { CLEAN_PASSES, makeQuiz, type QuizQuestion } from "@/lib/self-mastery/palaces/house-quiz";

type Stage =
  | { tour: number }
  | { quiz: QuizQuestion[]; index: number; picked: string | null; wrong: number }
  | { passed: { wrong: number } }
  | { learned: true };

/**
 * The ULM House tour: walk all 20 places in order, then a quiz ("What comes after …?"). Two clean passes in a row and the house is learned, so the
 * person can build palaces on it. A wrong answer shows the right one and starts the count of clean passes again.
 */
export function HouseTour({ routeId, random = Math.random }: { routeId: string; random?: () => number }) {
  const house = CURRENT_HOUSE;
  const names = useMemo(() => placeNames(house), [house]);
  const cards = useMemo<HouseCard[]>(() => house.places.map((p) => ({ title: p.name, lines: [house.rooms.find((r) => r.key === p.room)?.name ?? ""] })), [house]);
  const online = useOnline();
  const [stage, setStage] = useState<Stage>({ tour: 0 });
  const [streak, setStreak] = useState(0);
  const [pass, setPass] = useState(0);
  const [saving, setSaving] = useState(false);
  const [words, setWords] = useState<string | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const last = house.places.length - 1;

  const startPass = () => {
    setPass((n) => n + 1);
    setStage({ quiz: makeQuiz(names, random), index: 0, picked: null, wrong: 0 });
  };

  async function save() {
    setSaving(true);
    setWords(null);
    setProblem(null);
    const out = await runSave(() => learnHouse(routeId));
    setSaving(false);
    if (!out.ok) return setProblem({ failure: out.failure, message: out.message });
    if (!out.value.ok) return setWords(out.value.message);
    setStage({ learned: true });
  }

  function choose(choice: string) {
    if (!("quiz" in stage) || stage.picked !== null) return;
    const right = choice === stage.quiz[stage.index]!.answer;
    if (!right) setStreak(0);
    setStage({ ...stage, picked: choice, wrong: stage.wrong + (right ? 0 : 1) });
  }

  function nextQuestion() {
    if (!("quiz" in stage)) return;
    if (stage.index + 1 < stage.quiz.length) return setStage({ ...stage, index: stage.index + 1, picked: null });
    const clean = stage.wrong === 0;
    const now = clean ? streak + 1 : 0;
    setStreak(now);
    setStage({ passed: { wrong: stage.wrong } });
    if (now >= CLEAN_PASSES) void save();
  }

  const notices = (
    <>
      {words ? (
        <p role="alert" className="text-xs text-destructive">
          {words}
        </p>
      ) : null}
      {problem ? <SaveProblemNotice problem={problem} /> : null}
    </>
  );

  if ("tour" in stage) {
    const at = stage.tour;
    return (
      <div className="flex flex-col gap-4" data-testid="house-tour">
        <p className="text-xs text-muted-foreground" aria-live="polite">
          Tour · place {at + 1} of {house.places.length}
        </p>
        <HouseView
          house={house}
          at={at}
          cards={cards}
          label="The ULM House tour"
          onSelect={(index) => {
            if (Math.abs(index - at) === 1 && index >= 0 && index <= last) setStage({ tour: index });
          }}
        />
        <p className="text-sm text-muted-foreground">Stand at each place for a moment. See it, then say its name. The order is what you learn.</p>
        <div className="flex items-center justify-between gap-3">
          <Button type="button" variant="outline" disabled={at === 0} onClick={() => setStage({ tour: at - 1 })}>
            <ArrowLeft aria-hidden />
            Back
          </Button>
          {at === last ? (
            <Button type="button" onClick={startPass}>
              Start the quiz
              <ArrowRight aria-hidden />
            </Button>
          ) : (
            <Button type="button" onClick={() => setStage({ tour: at + 1 })}>
              Next
              <ArrowRight aria-hidden />
            </Button>
          )}
        </div>
      </div>
    );
  }

  if ("learned" in stage) {
    return (
      <div className="flex flex-col items-center gap-4 py-8 text-center" data-testid="house-learned">
        <p className="text-lg font-medium">You know the house. You can now build palaces on it.</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button asChild>
            <Link href="/library/palaces/new">Build a palace</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/library/palaces">Memory palaces</Link>
          </Button>
        </div>
      </div>
    );
  }

  if ("passed" in stage) {
    const clean = stage.passed.wrong === 0;
    const done = streak >= CLEAN_PASSES;
    return (
      <div className="flex flex-col gap-4" data-testid="house-pass">
        <p className="text-lg font-medium">{clean ? "Clean pass." : `${stage.passed.wrong} wrong in this pass.`}</p>
        <p className="text-sm text-muted-foreground" data-testid="house-streak">
          Clean passes in a row: {streak} of {CLEAN_PASSES}.
          {done ? "" : clean ? " One more and you know the house." : " Two clean passes in a row and you know the house."}
        </p>
        {done ? (
          saving ? (
            <p className="text-sm text-muted-foreground">Saving…</p>
          ) : (
            <Button type="button" className="self-start" disabled={!online} onClick={save}>
              Try saving again
            </Button>
          )
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={startPass}>
              Start the next pass
            </Button>
            <Button type="button" variant="outline" onClick={() => setStage({ tour: 0 })}>
              Walk the tour again
            </Button>
          </div>
        )}
        {notices}
      </div>
    );
  }

  const q = stage.quiz[stage.index]!;
  const right = stage.picked === q.answer;
  return (
    <div className="flex flex-col gap-4" data-testid="house-quiz">
      <p className="text-xs text-muted-foreground" aria-live="polite">
        Pass {pass} · question {stage.index + 1} of {stage.quiz.length} · clean passes in a row: {streak} of {CLEAN_PASSES}
      </p>
      <h2 className="text-2xl font-semibold">What comes after {q.place}?</h2>
      <div className="grid gap-2 sm:grid-cols-2" role="group" aria-label="Choices">
        {q.choices.map((choice) => (
          <Button
            key={choice}
            type="button"
            variant={stage.picked !== null && choice === q.answer ? "default" : "outline"}
            disabled={stage.picked !== null}
            onClick={() => choose(choice)}
          >
            {choice}
          </Button>
        ))}
      </div>
      {stage.picked !== null ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p role="status" className="flex items-center gap-1.5 text-sm" data-testid="house-feedback">
            {right ? <Check aria-hidden className="size-4" /> : <X aria-hidden className="size-4" />}
            {right ? "Right." : `Not quite. After ${q.place} comes ${q.answer}. The count of clean passes starts again.`}
          </p>
          <Button type="button" onClick={nextQuestion}>
            {stage.index + 1 < stage.quiz.length ? "Next question" : "Finish the pass"}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
