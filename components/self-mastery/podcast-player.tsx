"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Pause, Play, SkipBack, SkipForward } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { useNarration } from "@/components/reader/use-narration";
import { useLockScreen } from "@/components/shared/use-lock-screen";
import { useNaturalVoice } from "@/components/shared/use-natural-voice";
import { fallbackNote } from "@/lib/reader/natural-voice-backend";
import { DEFAULT_TTS_VOICE, SECOND_TTS_VOICE } from "@/lib/tts/voices";
import { WatchCaptions } from "./watch-captions";
import { removePodcastPart } from "@/app/(app)/library/[bookId]/podcast/actions";
import { runSave, type SaveProblem } from "@/lib/client/run-save";
import { watchVoices } from "@/lib/reader/web-speech-backend";
import type { SpeechVoiceInfo } from "@/lib/reader/narration";
import { playlist } from "@/lib/self-mastery/podcast/playlist";
import { HOSTS, minutes, type Line } from "@/lib/self-mastery/podcast/script";
import { pickVoices, voiceFor, type VoiceChoice } from "@/lib/self-mastery/podcast/voices";
import { storyAt as partAt } from "@/lib/self-mastery/stories/playlist";

export interface PlayerPart {
  lessonId: string;
  title: string;
  lines: Line[];
  topic: string;
  /** The part's number inside its topic. */
  number: number;
}

export const SPEEDS = [0.75, 1, 1.25, 1.5, 2] as const;
export const CANNOT_READ = "This browser can't read aloud. You can read every part below.";
export const TWO_VOICES = `${HOSTS.a} and ${HOSTS.b} are read by two different voices of your browser.`;
export const TWO_VOICES_NAMED = `${TWO_VOICES} Each line starts with the speaker's name.`;
export const ONE_VOICE = `Your browser has no two suitable voices here, so one voice reads both hosts: ${HOSTS.b} speaks lower than ${HOSTS.a} and each line starts with the speaker's name.`;
export const NO_VOICES = `Your browser hasn't listed any voices. Until it does, it reads with its own: ${HOSTS.b} speaks lower than ${HOSTS.a} and each line starts with the speaker's name.`;
export const NATURAL_VOICES = `${HOSTS.a} and ${HOSTS.b} are read by two natural voices, on your own OpenAI key.`;
export const REMOVE_WORDS = "Removing a part deletes its text. Making it again is another request with your own AI key.";

/**
 * The parts of a book's podcast: play, pause, speed, previous and next; one part follows another. The voices are the browser's own (the reader's narrator).
 * The text to read is fixed when the player appears: the page gives it a new key when the parts change (see PodcastView), so the same parts drawn again leave the
 * voice reading.
 */
export function PodcastPlayer({ parts }: { parts: PlayerPart[] }) {
  const [voices, setVoices] = useState<SpeechVoiceInfo[]>([]);
  /**
   * Browsers hand over their voices late. Whether names are spoken is part of the text, so it is fixed at the first Play: a late list never cuts off what is being
   * read. The two voices are fixed at the first Play that has two; until then a voice that arrives is used from the next line on.
   */
  const [fixed, setFixed] = useState<VoiceChoice | null>(null);
  const [fixedNames, setFixedNames] = useState<boolean | null>(null);
  useEffect(() => watchVoices(setVoices), []);
  const choice = fixed ?? pickVoices(voices);
  // the natural (OpenAI) voices when the person has a key: two clearly different voices, so no names are needed
  const natural = useNaturalVoice();
  const sayNames = fixedNames ?? (natural === true ? false : choice.mode === "one");
  const [text] = useState(parts);
  const { words, starts, speakerAt } = useMemo(() => playlist(text, sayNames), [text, sayNames]);

  const [current, setCurrent] = useState(0);
  const [rate, setRate] = useState<number>(1);
  const [ended, setEnded] = useState(false);
  const [watch, setWatch] = useState(false);
  /** The word being read, for the picture's caption; null: the start of the current part. */
  const [word, setWord] = useState<number | null>(null);
  /** The word to go on from after a pause; null: the start of the current part. */
  const resume = useRef<number | null>(null);

  const narration = useNarration({
    words,
    rate,
    voiceUri: null,
    natural: natural === true,
    voiceFor: (word) => {
      const speaker = speakerAt(word);
      return { ...voiceFor(choice, speaker), ttsVoice: speaker === "a" ? DEFAULT_TTS_VOICE : SECOND_TTS_VOICE };
    },
    onWord: (word) => {
      resume.current = word;
      setWord(word);
      setCurrent(partAt(starts, word));
    },
    onFinish: () => {
      resume.current = null;
      setWord(null);
      setCurrent(0);
      setEnded(true);
    },
  });
  const { restart, pause, start, speaking, known, supported, error, fallback } = narration;
  const deviceNote = fallbackNote(fallback ?? (natural === false ? "no_key" : null));

  // a new speed applies at once to what is being read
  useEffect(() => {
    restart();
  }, [rate, restart]);

  const playFrom = (word: number) => {
    setEnded(false);
    setFixedNames(sayNames);
    if (choice.mode === "two") setFixed(choice);
    resume.current = word;
    setWord(word);
    setCurrent(partAt(starts, word));
    start(word);
  };
  /** Previous and next: keep playing when playing, otherwise only move there. */
  const go = (index: number) => {
    setEnded(false);
    setCurrent(index);
    resume.current = null;
    setWord(null);
    if (speaking) playFrom(starts[index]!);
  };

  const here = Math.min(current, parts.length - 1);
  const shown = word ?? starts[here] ?? 0;
  useLockScreen({
    speaking,
    title: parts[here]?.title ?? "Podcast",
    album: parts[here]?.topic ?? "",
    onPlay: () => playFrom(resume.current ?? starts[here]!),
    onPause: () => void pause(),
    onNext: here < parts.length - 1 ? () => go(here + 1) : null,
    onPrevious: here > 0 ? () => go(here - 1) : null,
  });

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {!known ? null : supported ? (
        <div className="flex flex-col gap-2 rounded-2xl border border-border/60 bg-card p-4" data-testid="podcast-controls">
          <p className="text-sm" data-testid="now-part">
            {speaking ? "Playing" : "Part"} {here + 1} of {parts.length}: <span className="font-medium">{parts[here]?.title}</span>
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5">
              <Button type="button" variant="outline" className="min-h-11 max-sm:gap-1 max-sm:px-2" disabled={here === 0} onClick={() => go(here - 1)}>
                <SkipBack aria-hidden className="size-4" /> Previous
              </Button>
              {speaking ? (
                <Button type="button" className="min-h-11 max-sm:gap-1 max-sm:px-2" onClick={() => void pause()}>
                  <Pause aria-hidden className="size-4" /> Pause
                </Button>
              ) : (
                <Button type="button" className="min-h-11 max-sm:gap-1 max-sm:px-2" onClick={() => playFrom(resume.current ?? starts[here]!)}>
                  <Play aria-hidden className="size-4" /> Play
                </Button>
              )}
              <Button type="button" variant="outline" className="min-h-11 max-sm:gap-1 max-sm:px-2" disabled={here >= parts.length - 1} onClick={() => go(here + 1)}>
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
          {watch ? <WatchCaptions doc={words} word={shown} title={parts[here]?.title ?? ""} speaker={HOSTS[speakerAt(shown)]} moving={speaking} /> : null}
          <p className="text-xs text-muted-foreground" data-testid="voice-note">
            {natural === true && !fallback ? NATURAL_VOICES : choice.mode === "two" ? (sayNames ? TWO_VOICES_NAMED : TWO_VOICES) : voices.length > 0 ? ONE_VOICE : NO_VOICES}
          </p>
          <p className="text-xs text-muted-foreground empty:hidden" data-testid="device-voice-note">
            {deviceNote}
          </p>
          <p className="text-xs text-muted-foreground">One part follows another. Keep this page open: locking the phone can stop the reading. The lock screen and headphone buttons may also work, depending on your phone.</p>
          <p aria-live="polite" className="text-sm empty:hidden" data-testid="podcast-status">
            {error ? "The browser's voice stopped. Press Play to try again, or read the part below." : ended ? "That was the last part." : null}
          </p>
        </div>
      ) : (
        <p className="text-sm" role="status" data-testid="cannot-read">
          {CANNOT_READ}
        </p>
      )}

      <p id="remove-words" className="text-xs text-muted-foreground">
        {REMOVE_WORDS}
      </p>

      <ol className="flex min-w-0 flex-col gap-3" aria-label="Parts">
        {parts.map((p, i) => (
          <li key={p.lessonId} aria-current={supported && i === here ? "true" : undefined} className="flex min-w-0 flex-col items-start gap-2 rounded-2xl border border-border/40 bg-card p-4 aria-[current=true]:border-foreground/60" data-testid="podcast-part">
            <p className="text-xs text-muted-foreground">
              {p.topic} · part {p.number} · about {minutes(p.lines)} min
            </p>
            <h2 className="text-base font-semibold">{p.title}</h2>
            {supported ? (
              <Button type="button" variant="outline" className="min-h-11" aria-label={`Play from here: ${p.title}`} onClick={() => playFrom(starts[i]!)}>
                <Play aria-hidden className="size-4" /> Play from here
              </Button>
            ) : null}
            <details className="w-full min-w-0" open={known && !supported}>
              <summary className="min-h-11 cursor-pointer py-3 text-sm">Read the text</summary>
              <div className="flex flex-col gap-2 text-sm" data-testid="part-text">
                {p.lines.map((line, n) => (
                  <p key={n}>
                    <span className="font-medium">{HOSTS[line.speaker]}:</span> {line.text}
                  </p>
                ))}
              </div>
            </details>
            <RemovePart lessonId={p.lessonId} title={p.title} />
          </li>
        ))}
      </ol>
    </div>
  );
}

function RemovePart({ lessonId, title }: { lessonId: string; title: string }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  async function remove() {
    setBusy(true);
    setProblem(null);
    const out = await runSave(async () => {
      const r = await removePodcastPart(lessonId);
      if (!r.ok) throw new Error("not removed");
      return r;
    }, { failedMessage: "Couldn't remove it. Try again." });
    setBusy(false);
    if (!out.ok) setProblem({ failure: out.failure, message: out.message });
  }
  return (
    <>
      <Button type="button" variant="ghost" className="min-h-11" disabled={busy} aria-label={`Remove this part: ${title}`} aria-describedby="remove-words" onClick={() => void remove()}>
        {busy ? "Removing…" : "Remove"}
      </Button>
      {problem ? <SaveProblemNotice problem={problem} /> : null}
    </>
  );
}
