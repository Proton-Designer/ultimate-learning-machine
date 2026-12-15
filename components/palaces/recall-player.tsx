"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { Check, Eye, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { SpeakAnswer } from "@/components/shared/speak-answer";
import { logRecallWalk } from "@/app/(app)/library/palaces/palace-actions";
import { runSave, type SaveProblem } from "@/lib/client/run-save";
import { useOnline } from "@/lib/client/use-online";
import { dueWords } from "@/lib/self-mastery/palaces/ladder";
import { HouseView } from "@/components/palaces/house-view";
import { VideoView } from "@/components/palaces/video-view";
import { PhotoView } from "@/components/palaces/photo-view";
import type { House } from "@/lib/self-mastery/palaces/house";
import { houseCards, type WalkVideo } from "./walk-player";

export interface RecallStop {
  spotId: string;
  position: number;
  place: string;
  item: string;
  detail: string;
  image: string;
  /** a photo stop: the signed link to its photo */
  photo?: string;
}
type Direction = "forward" | "backward";

const MAX_ANSWER = 500;

/**
 * Recalling a palace: only the place is shown, and the person types or says what is there, then reveals it and marks Got it or Missed (their own
 * judgement; nothing grades it). At the end the score is saved: only the marks, never what they wrote. Missed items link to their pictures.
 * With `house` (`?view=3d`), the house view shows the place, and the card on it stays hidden until "Show what's here". Taps on the house do nothing.
 */
export function RecallPlayer({ palaceId, title, direction, stops, house, video }: { palaceId: string; title: string; direction: Direction; stops: RecallStop[]; house?: House; video?: WalkVideo }) {
  const online = useOnline();
  const ids = useId();
  const order = direction === "backward" ? [...stops].reverse() : stops;
  const [at, setAt] = useState(0);
  const [answer, setAnswer] = useState("");
  const [shown, setShown] = useState(false);
  const [missed, setMissed] = useState<string[]>([]);
  const [finished, setFinished] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<{ total: number; recalled: number; dueAt: string | null } | null>(null);
  const [words, setWords] = useState<string | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const back = `/library/palaces/${palaceId}`;
  const stop = order[at];

  async function save(marks: string[]) {
    setSaving(true);
    setWords(null);
    setProblem(null);
    const out = await runSave(() => logRecallWalk(palaceId, direction, marks));
    setSaving(false);
    if (!out.ok) return setProblem({ failure: out.failure, message: out.message });
    if (!out.value.ok) return setWords(out.value.message);
    setSaved({ total: out.value.total, recalled: out.value.recalled, dueAt: out.value.dueAt });
  }

  function mark(got: boolean) {
    if (!stop) return;
    const marks = got ? missed : [...missed, stop.spotId];
    setMissed(marks);
    setAnswer("");
    setShown(false);
    if (at + 1 < order.length) return setAt(at + 1);
    setFinished(true);
    void save(marks);
  }

  const header = (
    <div className="flex items-center justify-between gap-3">
      <span className="truncate text-sm text-muted-foreground">{title}</span>
      <Button asChild size="icon-sm" variant="ghost" aria-label="Leave the recall">
        <Link href={back}>
          <X />
        </Link>
      </Button>
    </div>
  );

  if (order.length === 0) {
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-6 px-4 py-6" data-testid="recall-player">
        {header}
        <p className="text-sm text-muted-foreground" data-testid="recall-empty">
          This palace has no items on its places yet. <Link href={back} className="underline underline-offset-4">Place some first</Link>.
        </p>
      </div>
    );
  }

  if (finished) {
    const got = order.length - missed.length;
    const lost = order.filter((s) => missed.includes(s.spotId));
    return (
      <div className="mx-auto flex w-full max-w-xl flex-col gap-5 px-4 py-6" data-testid="recall-player">
        {header}
        <div className="flex flex-col gap-1" data-testid="recall-score">
          <p className="text-3xl font-semibold tabular-nums">
            {got} of {order.length}
          </p>
          <p className="text-sm text-muted-foreground">
            {lost.length === 0 ? "Every place, from memory." : "A miss usually means the picture was too weak. Make it bigger, odder, louder."}
          </p>
        </div>
        {lost.length > 0 ? (
          <section aria-labelledby={`${ids}-missed`} className="flex flex-col gap-2">
            <h2 id={`${ids}-missed`} className="text-sm font-medium">
              Missed
            </h2>
            <ul className="flex flex-col gap-2" data-testid="recall-missed">
              {lost.map((s) => (
                <li key={s.spotId} className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/40 bg-card p-3">
                  <span className="min-w-0 text-sm">
                    <span className="text-muted-foreground">{s.place}:</span> {s.item}
                  </span>
                  <Link href={`${back}?edit=${s.spotId}#spot-${s.spotId}`} className="text-sm underline underline-offset-4">
                    Fix the picture
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          {saved ? (
            <span role="status" className="text-xs text-muted-foreground">
              Score saved.{saved.dueAt ? ` Next walk ${dueWords(saved.dueAt, new Date())}.` : ""}
            </span>
          ) : saving ? (
            <span className="text-xs text-muted-foreground">Saving your score…</span>
          ) : (
            <Button type="button" size="sm" variant="outline" disabled={!online} onClick={() => save(missed)}>
              Save the score again
            </Button>
          )}
          <Button asChild size="sm">
            <Link href={back}>Back to the palace</Link>
          </Button>
        </div>
        {words ? (
          <p role="alert" className="text-xs text-destructive">
            {words}
          </p>
        ) : null}
        {problem ? <SaveProblemNotice problem={problem} /> : null}
      </div>
    );
  }

  return (
    <div className="mx-auto flex min-h-[80dvh] w-full max-w-xl flex-col gap-5 px-4 py-6" data-testid="recall-player">
      {header}
      <p className="text-xs text-muted-foreground" aria-live="polite">
        Recall {direction === "forward" ? "forward" : "backward"} · {at + 1} of {order.length}
      </p>
      {stop!.photo ? (
        <PhotoView
          src={stop!.photo}
          at={stop!.position - 1}
          card={{ place: stop!.place, title: stop!.item, lines: [stop!.detail, stop!.image].filter(Boolean), hidden: !shown }}
          label={`${title}: your photo of ${stop!.place}`}
        />
      ) : null}
      {video ? (
        // kept mounted (hidden at a photo stop) so the video doesn't load again
        <div className={stop!.photo ? "hidden" : "contents"}>
          <VideoView
            src={video.src}
            times={video.times}
            at={stop!.position - 1}
            card={{ place: stop!.place, title: stop!.item, lines: [stop!.detail, stop!.image].filter(Boolean), hidden: !shown }}
            label={`${title}: your recorded walk`}
          />
        </div>
      ) : stop!.photo ? null : house ? (
        <HouseView house={house} at={stop!.position - 1} cards={houseCards(house, [stop!], !shown)} label={`${title}: the ULM House`} onSelect={() => {}} />
      ) : null}
      <div className="flex flex-col gap-4 rounded-3xl border border-border/40 bg-card p-6" data-testid="recall-stop">
        {house || video || stop!.photo ? null : (
          <>
            <span className="text-xs uppercase tracking-wide text-muted-foreground">Place {stop!.position}</span>
            <h1 className="text-3xl font-semibold leading-tight [overflow-wrap:anywhere]">{stop!.place}</h1>
          </>
        )}
        <label htmlFor={`${ids}-answer`} className="text-sm">
          What is here?
        </label>
        <textarea
          id={`${ids}-answer`}
          rows={2}
          value={answer}
          maxLength={MAX_ANSWER}
          disabled={shown}
          placeholder="See the place, then say what you find there."
          className="w-full min-w-0 resize-y rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
          onChange={(e) => setAnswer(e.target.value)}
        />
        <SpeakAnswer value={answer} onChange={setAnswer} max={MAX_ANSWER} stop={shown} />
        {shown && !house && !video && !stop!.photo ? (
          <div className="flex flex-col gap-2 border-t border-border/40 pt-4" data-testid="recall-answer">
            <p className="text-xl [overflow-wrap:anywhere]">{stop!.item}</p>
            {stop!.detail ? <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{stop!.detail}</p> : null}
            {stop!.image ? <p className="text-sm italic [overflow-wrap:anywhere]">{stop!.image}</p> : null}
          </div>
        ) : null}
      </div>
      {shown ? (
        <div className="flex items-center justify-between gap-3">
          <Button type="button" variant="outline" onClick={() => mark(false)}>
            <X aria-hidden />
            Missed
          </Button>
          <Button type="button" onClick={() => mark(true)}>
            <Check aria-hidden />
            Got it
          </Button>
        </div>
      ) : (
        <Button type="button" className="self-end" onClick={() => setShown(true)}>
          <Eye aria-hidden />
          Show what&apos;s here
        </Button>
      )}
    </div>
  );
}
