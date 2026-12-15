"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ArrowLeft, ArrowRight, Volume2, VolumeX, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { logLearnWalk } from "@/app/(app)/library/palaces/palace-actions";
import { runSave, type SaveProblem } from "@/lib/client/run-save";
import { createWebSpeechBackend, isSpeechSupported } from "@/lib/reader/web-speech-backend";
import { HouseView } from "@/components/palaces/house-view";
import { VideoView } from "@/components/palaces/video-view";
import { PhotoView } from "@/components/palaces/photo-view";
import type { House, HouseCard } from "@/lib/self-mastery/palaces/house";

export interface Stop {
  position: number;
  place: string;
  item: string;
  detail: string;
  image: string;
  /** a photo stop: the signed link to its photo */
  photo?: string;
}
type Direction = "forward" | "backward";
type Stage = { walking: Direction; at: number } | { between: true } | { done: true };

/** What is read aloud at one stop. */
export const spoken = (stop: Stop) => [stop.place, stop.item, stop.image].filter(Boolean).join(". ");
const SWIPE_PX = 40;

/** One card per house place: a stop's item, with its note and picture (empty ones left out), on the place at its route position. */
export function houseCards(house: House, stops: readonly { position: number; item: string; detail: string; image: string }[], hidden = false): (HouseCard | null)[] {
  const cards: (HouseCard | null)[] = house.places.map(() => null);
  for (const s of stops) {
    if (s.position >= 1 && s.position <= cards.length) cards[s.position - 1] = { title: s.item, lines: [s.detail, s.image].filter(Boolean), ...(hidden ? { hidden: true } : {}) };
  }
  return cards;
}
const noSubscribe = () => () => {};

/**
 * Learning a palace, one place per screen: the place large, the item and its picture under it. First forward, then backward, as the book says.
 * Arrow keys, swipes and buttons move between places. Each finished direction is logged; a failed log never stops the walk. With `house` (a palace
 * on the ULM House, `?view=3d`), the house view stands in for the place card: a stop at route position p is house place p.
 */
/** A recorded walk to show the stops on: the signed video link and each route place's time in it (index = position - 1). */
export interface WalkVideo {
  src: string;
  times: number[];
}

export function WalkPlayer({ palaceId, title, stops, house, video }: { palaceId: string; title: string; stops: Stop[]; house?: House; video?: WalkVideo }) {
  const [stage, setStage] = useState<Stage>({ walking: "forward", at: 0 });
  const [aloud, setAloud] = useState(false);
  const canSpeak = useSyncExternalStore(noSubscribe, isSpeechSupported, () => false);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [words, setWords] = useState<string | null>(null);
  const speech = useRef<ReturnType<typeof createWebSpeechBackend>>(null);
  const touchX = useRef<number | null>(null);
  const back = `/library/palaces/${palaceId}`;
  const cards = useMemo(() => (house ? houseCards(house, stops) : []), [house, stops]);

  useEffect(() => () => speech.current?.cancel(), []);

  const order = "walking" in stage && stage.walking === "backward" ? [...stops].reverse() : stops;
  const stop = "walking" in stage ? order[stage.at] : undefined;

  useEffect(() => {
    if (!aloud || !stop) return;
    speech.current ??= createWebSpeechBackend();
    speech.current?.cancel();
    speech.current?.speak(spoken(stop), { rate: 1, voiceUri: null }, { onBoundary: () => {}, onEnd: () => {}, onError: () => {} });
  }, [aloud, stop]);

  const finish = useCallback(
    async (direction: Direction) => {
      setStage(direction === "forward" ? { between: true } : { done: true });
      setProblem(null);
      setWords(null);
      const out = await runSave(() => logLearnWalk(palaceId, direction));
      if (!out.ok) setProblem({ failure: out.failure, message: out.message });
      else if (!out.value.ok) setWords(out.value.message);
    },
    [palaceId],
  );

  const step = useCallback(
    (by: 1 | -1) => {
      if (!("walking" in stage)) return;
      const next = stage.at + by;
      if (next < 0) return;
      if (next >= stops.length) return void finish(stage.walking);
      setStage({ walking: stage.walking, at: next });
    },
    [stage, stops.length, finish],
  );

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") step(1);
      else if (e.key === "ArrowLeft") step(-1);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [step]);

  const shell = (body: React.ReactNode) => (
    <div className="mx-auto flex min-h-[80dvh] w-full max-w-xl flex-col gap-6 px-4 py-6" data-testid="walk-player">
      <div className="flex items-center justify-between gap-3">
        <span className="truncate text-sm text-muted-foreground">{title}</span>
        <div className="flex items-center gap-1">
          {canSpeak ? (
            <Button type="button" size="icon-sm" variant="ghost" aria-pressed={aloud} aria-label={aloud ? "Stop reading aloud" : "Read aloud"} onClick={() => (aloud ? (speech.current?.cancel(), setAloud(false)) : setAloud(true))}>
              {aloud ? <VolumeX /> : <Volume2 />}
            </Button>
          ) : null}
          <Button asChild size="icon-sm" variant="ghost" aria-label="Leave the walk">
            <Link href={back}>
              <X />
            </Link>
          </Button>
        </div>
      </div>
      {body}
      {words ? (
        <p role="alert" className="text-xs text-destructive">
          {words}
        </p>
      ) : null}
      {problem ? <SaveProblemNotice problem={problem} /> : null}
    </div>
  );

  if (stops.length === 0) {
    return shell(
      <p className="text-sm text-muted-foreground" data-testid="walk-empty">
        This palace has no items on its places yet. <Link href={back} className="underline underline-offset-4">Place some first</Link>.
      </p>,
    );
  }

  if ("between" in stage) {
    return shell(
      <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center" data-testid="walk-between">
        <p className="text-lg font-medium">Forward walk done.</p>
        <p className="max-w-sm text-sm text-muted-foreground">Now walk it backward, from the last place to the first. It fixes the order in your mind.</p>
        <Button type="button" onClick={() => setStage({ walking: "backward", at: 0 })}>
          Walk it backward
        </Button>
        <Link href={back} className="text-sm text-muted-foreground underline underline-offset-4">
          Stop here
        </Link>
      </div>,
    );
  }

  if ("done" in stage) {
    return shell(
      <div className="flex flex-1 flex-col items-center justify-center gap-4 text-center" data-testid="walk-done">
        <p className="text-lg font-medium">Walked both ways.</p>
        <p className="max-w-sm text-sm text-muted-foreground">Come back in about 10 minutes and walk it backward once more, from memory.</p>
        <Button asChild>
          <Link href={back}>Back to the palace</Link>
        </Button>
      </div>,
    );
  }

  const at = stage.at;
  return shell(
    <>
      <p className="text-xs text-muted-foreground" aria-live="polite">
        {stage.walking === "forward" ? "Forward" : "Backward"} · {at + 1} of {stops.length}
      </p>
      {stop!.photo ? (
        <PhotoView src={stop!.photo} at={stop!.position - 1} card={{ place: stop!.place, title: stop!.item, lines: [stop!.detail, stop!.image].filter(Boolean) }} label={`${title}: your photo of ${stop!.place}`} />
      ) : null}
      {video ? (
        // kept mounted (hidden at a photo stop) so the video doesn't load again
        <div className={stop!.photo ? "hidden" : "contents"}>
          <VideoView
            src={video.src}
            times={video.times}
            at={stop!.position - 1}
            card={{ place: stop!.place, title: stop!.item, lines: [stop!.detail, stop!.image].filter(Boolean) }}
            label={`${title}: your recorded walk`}
          />
        </div>
      ) : stop!.photo ? null : house ? (
        <HouseView
          house={house}
          at={stop!.position - 1}
          cards={cards}
          label={`${title}: the ULM House`}
          onSelect={(index) => {
            // only the next or the previous stop, the same as the arrow keys
            const k = order.findIndex((s) => s.position - 1 === index);
            if (k === at + 1) step(1);
            else if (k === at - 1 && k >= 0) step(-1);
          }}
        />
      ) : (
      <div
        className="flex flex-1 touch-pan-y flex-col justify-center gap-4 rounded-3xl border border-border/40 bg-card p-6"
        data-testid="walk-stop"
        onTouchStart={(e) => (touchX.current = e.touches[0]?.clientX ?? null)}
        onTouchEnd={(e) => {
          const start = touchX.current;
          const end = e.changedTouches[0]?.clientX;
          touchX.current = null;
          if (start == null || end == null || Math.abs(end - start) < SWIPE_PX) return;
          step(end < start ? 1 : -1);
        }}
      >
        <span className="text-xs uppercase tracking-wide text-muted-foreground">Place {stop!.position}</span>
        <h1 className="text-3xl font-semibold leading-tight [overflow-wrap:anywhere]">{stop!.place}</h1>
        <p className="text-xl [overflow-wrap:anywhere]">{stop!.item}</p>
        {stop!.detail ? <p className="text-sm text-muted-foreground [overflow-wrap:anywhere]">{stop!.detail}</p> : null}
        {stop!.image ? (
          <p className="text-base italic [overflow-wrap:anywhere]">{stop!.image}</p>
        ) : (
          <p className="text-sm text-muted-foreground">No picture yet. Make one up now: see the item at this place, big and strange.</p>
        )}
      </div>
      )}
      <div className="flex items-center justify-between gap-3">
        <Button type="button" variant="outline" disabled={at === 0} onClick={() => step(-1)}>
          <ArrowLeft aria-hidden />
          Back
        </Button>
        <Button type="button" onClick={() => step(1)}>
          {at === stops.length - 1 ? "Finish" : "Next"}
          <ArrowRight aria-hidden />
        </Button>
      </div>
    </>,
  );
}
