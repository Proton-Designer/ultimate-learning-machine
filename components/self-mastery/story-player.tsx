"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useNarration } from "@/components/reader/use-narration";
import { useLockScreen } from "@/components/shared/use-lock-screen";
import { useNaturalVoice } from "@/components/shared/use-natural-voice";
import { fallbackNote } from "@/lib/reader/natural-voice-backend";
import { WatchCaptions } from "./watch-captions";
import { playlist, storyAt } from "@/lib/self-mastery/stories/playlist";
import type { ListedStory } from "@/lib/self-mastery/stories/store";
import { StoryText } from "./lesson-story";

export const SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;
export const CANNOT_READ = "This browser can't read aloud. You can read every story below.";

/**
 * The Stories list: play, pause, speed, previous and next; one story follows another. The voice is the browser's own (the reader's narrator). The text to read
 * is fixed when the player appears: the page gives it a new key when the stories change (see StoriesView).
 */
export function StoryPlayer({ stories }: { stories: ListedStory[] }) {
  const [{ words, starts }] = useState(() => playlist(stories));
  const [current, setCurrent] = useState(0);
  const [rate, setRate] = useState<number>(1);
  const [ended, setEnded] = useState(false);
  const [watch, setWatch] = useState(false);
  /** The word being read, for the picture's caption. */
  const [word, setWord] = useState(0);
  /** The word to go on from. */
  const at = useRef(0);

  // the natural (OpenAI) voice when the person has a key; the device's voice otherwise or if it fails
  const natural = useNaturalVoice();
  const narration = useNarration({
    words,
    rate,
    voiceUri: null,
    natural: natural === true,
    onWord: (word) => {
      at.current = word;
      setWord(word);
      setCurrent(storyAt(starts, word));
    },
    onFinish: () => {
      at.current = 0;
      setWord(0);
      setCurrent(0);
      setEnded(true);
    },
  });
  const { restart, pause, start, speaking, known, supported, error, fallback } = narration;
  const voiceNote = fallbackNote(fallback ?? (natural === false ? "no_key" : null));

  /** The story named in the address, until it has been brought onto the screen. */
  const toShow = useRef<string | null>(null);

  // "Listen in Stories" on a lesson names its story in the address: Play then starts there. Read once, after the page is in the browser; nothing plays by itself.
  useEffect(() => {
    const linked = stories.findIndex((s) => window.location.hash === `#story-${s.lessonId}`);
    if (linked < 0) return;
    toShow.current = stories[linked]!.lessonId;
    at.current = starts[linked]!;
    // the address is only known in the browser: the server render cannot read it
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCurrent(linked);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once: a later redraw must not move the person back
  }, []);

  // the controls and the buttons appear once the browser has been asked and push the stories down, so the named one is brought into view after that
  useEffect(() => {
    if (!known || !toShow.current) return;
    document.getElementById(`story-${toShow.current}`)?.scrollIntoView?.({ block: "start" });
    toShow.current = null;
  }, [known]);

  // a new speed applies at once to what is being read
  useEffect(() => {
    restart();
  }, [rate, restart]);

  const playFrom = (word: number) => {
    setEnded(false);
    at.current = word;
    setWord(word);
    setCurrent(storyAt(starts, word));
    start(word);
  };
  /** Previous and next: keep playing when playing, otherwise only move there. */
  const go = (index: number) => {
    setEnded(false);
    at.current = starts[index]!;
    setWord(starts[index]!);
    setCurrent(index);
    if (speaking) start(starts[index]!);
  };

  const here = Math.min(current, stories.length - 1);
  useLockScreen({
    speaking,
    title: stories[here]?.title ?? "Stories",
    album: stories[here]?.bookTitle ?? "",
    onPlay: () => playFrom(at.current),
    onPause: () => {
      at.current = pause();
    },
    onNext: here < stories.length - 1 ? () => go(here + 1) : null,
    onPrevious: here > 0 ? () => go(here - 1) : null,
  });

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {!known ? null : supported ? (
        <div className="flex flex-col gap-2 rounded-2xl border border-border/60 bg-card p-4" data-testid="story-controls">
          <p className="text-sm [overflow-wrap:anywhere]" data-testid="now-story">
            Story {here + 1} of {stories.length}: <span className="font-medium">{stories[here]?.title}</span>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5">
              <Button type="button" variant="outline" className="min-h-11 max-sm:gap-1 max-sm:px-2" disabled={here === 0} onClick={() => go(here - 1)}>
                <SkipBack aria-hidden className="size-4" /> Previous
              </Button>
              {speaking ? (
                <Button type="button" className="min-h-11 max-sm:gap-1 max-sm:px-2" onClick={() => (at.current = pause())}>
                  <Pause aria-hidden className="size-4" /> Pause
                </Button>
              ) : (
                <Button type="button" className="min-h-11 max-sm:gap-1 max-sm:px-2" onClick={() => playFrom(at.current)}>
                  <Play aria-hidden className="size-4" /> Play
                </Button>
              )}
              <Button type="button" variant="outline" className="min-h-11 max-sm:gap-1 max-sm:px-2" disabled={here >= stories.length - 1} onClick={() => go(here + 1)}>
                Next <SkipForward aria-hidden className="size-4" />
              </Button>
            </div>
            <Button type="button" variant="outline" className="min-h-11" aria-pressed={watch} onClick={() => setWatch(!watch)}>
              {watch ? "Hide the picture" : "Watch"}
            </Button>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              Speed
              <select value={rate} onChange={(e) => setRate(Number(e.target.value))} className="h-11 rounded-md border bg-background px-2">
                {SPEEDS.map((s) => (
                  <option key={s} value={s}>
                    {s}×
                  </option>
                ))}
              </select>
            </label>
          </div>
          {watch ? <WatchCaptions doc={words} word={word} title={stories[here]?.title ?? ""} moving={speaking} /> : null}
          {voiceNote ? (
            <p className="text-xs text-muted-foreground" data-testid="voice-note">
              {voiceNote}
            </p>
          ) : null}
          <p className="text-xs text-muted-foreground">One story follows another. Keep this page open; some phones stop reading when the screen locks. The lock screen and headphone buttons may also work, depending on your phone.</p>
          <p aria-live="polite" className="text-sm empty:hidden" data-testid="story-status">
            {error ? "The browser's voice stopped. Press Play to try again, or read the story below." : ended ? "That was the last story." : null}
          </p>
        </div>
      ) : (
        <p className="text-sm" role="status" data-testid="cannot-read">
          {CANNOT_READ}
        </p>
      )}

      <ol className="flex min-w-0 flex-col gap-3">
        {stories.map((s, i) => (
          <li key={s.lessonId} id={`story-${s.lessonId}`} aria-current={supported && i === here ? "true" : undefined} className="flex min-w-0 scroll-mt-20 flex-col items-start gap-2 rounded-2xl border border-border/40 bg-card p-4 aria-[current=true]:border-foreground/60">
            <h2 className="text-base font-semibold [overflow-wrap:anywhere]">{s.title}</h2>
            <Link href={`/library/${s.bookId}#lesson-${s.lessonId}`} className="inline-flex min-h-11 items-center text-xs text-muted-foreground underline underline-offset-4 [overflow-wrap:anywhere]">
              {s.bookTitle}
            </Link>
            {supported ? (
              <Button type="button" variant="outline" className="min-h-11" aria-label={`Play from here: ${s.title}`} onClick={() => playFrom(starts[i]!)}>
                <Play aria-hidden className="size-4" /> Play from here
              </Button>
            ) : null}
            <details className="w-full min-w-0" open={known && !supported}>
              <summary className="min-h-11 cursor-pointer py-3 text-sm">Read the text</summary>
              <StoryText text={s.story} />
            </details>
          </li>
        ))}
      </ol>
    </div>
  );
}
