"use client";

import { Fragment, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Camera, ChevronLeft, ChevronRight, MapPin, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PLACE_NAME_MAX, VIDEO_LIMITS, clock, defaultStopName, nudge, slotFor } from "@/lib/self-mastery/palaces/video-stops";
import { captureFrame, seekTo } from "@/lib/self-mastery/palaces/walk-files";

/**
 * One stop while it is being edited: its saved id (if any), name, time, the frame to show, and a new frame still to upload (blob). A photo stop
 * (`photo`) has no time in the video (atMs is ignored): its frame is the photo, already saved.
 */
export interface EditStop {
  key: string;
  id?: string;
  name: string;
  atMs: number;
  frame: string;
  blob?: Blob;
  photo?: boolean;
  /** added from a photo just now: shown highlighted until renamed */
  fresh?: boolean;
}

/** The list index a new video stop takes: before the video stop it comes before in time (slot among the video stops), else after the last one. */
export function listIndexForSlot(stops: readonly EditStop[], slot: number): number {
  const timed = stops.flatMap((s, i) => (s.photo ? [] : [i]));
  if (slot < timed.length) return timed[slot]!;
  return timed.length > 0 ? timed[timed.length - 1]! + 1 : stops.length;
}

/** The list with stops i and j swapped. A photo stop moves between the video's stops; those stay in time order. */
const swap = (stops: readonly EditStop[], i: number, j: number): EditStop[] => {
  const copy = [...stops];
  [copy[i], copy[j]] = [copy[j]!, copy[i]!];
  return copy;
};

let made = 0;
export const newStopKey = () => `s${Date.now().toString(36)}${(made++).toString(36)}`;

/**
 * The video of a walk with its stops: a timeline with a mark per stop, "Add stop here" at the current time, and per stop its frame, name, time, a
 * half-second nudge each way (which takes the frame again) and remove. Controlled: the caller owns `stops`.
 */
export function VideoStopEditor({
  src,
  durationMs,
  stops,
  onStops,
  disabled = false,
  addHere,
}: {
  src: string;
  durationMs: number;
  stops: EditStop[];
  onStops: (stops: EditStop[]) => void;
  disabled?: boolean;
  /** what goes between two stops (index of the stop after it) and after the last (index = length): the "Add a stop here" pill */
  addHere?: (index: number) => React.ReactNode;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [busy, setBusy] = useState(false);
  const [words, setWords] = useState<string | null>(null);
  // the video's own stops: photo stops have no time
  const timedIdx = stops.flatMap((s, i) => (s.photo ? [] : [i]));
  const times = timedIdx.map((i) => stops[i]!.atMs);

  const frameAt = async (ms: number): Promise<{ blob: Blob; url: string } | null> => {
    const v = video.current;
    if (!v) return null;
    v.pause();
    await seekTo(v, ms);
    try {
      const blob = await captureFrame(v);
      return { blob, url: URL.createObjectURL(blob) };
    } catch {
      setWords("Couldn't take a frame from this video here. Try again, or reload the page.");
      return null;
    }
  };

  const add = async () => {
    const v = video.current;
    if (!v || busy) return;
    setWords(null);
    const at = Math.round(v.currentTime * 1000);
    const slot = slotFor(times, at, durationMs);
    if (slot === -1) return setWords("There is already a stop within 1.5 seconds of this point. Move the video on a little.");
    if (stops.length >= VIDEO_LIMITS.maxStops) return setWords(`A walk holds at most ${VIDEO_LIMITS.maxStops} stops.`);
    setBusy(true);
    const frame = await frameAt(at);
    setBusy(false);
    if (!frame) return;
    const next = [...stops];
    next.splice(listIndexForSlot(stops, slot), 0, { key: newStopKey(), name: "", atMs: at, frame: frame.url, blob: frame.blob });
    onStops(next);
  };

  const move = async (i: number, by: number) => {
    if (busy) return;
    setWords(null);
    const t = nudge(times, timedIdx.indexOf(i), by, durationMs);
    if (t === null) return setWords("That would put two stops too close together, or past the end.");
    setBusy(true);
    const frame = await frameAt(t);
    setBusy(false);
    if (!frame) return;
    onStops(stops.map((s, k) => (k === i ? { ...s, atMs: t, frame: frame.url, blob: frame.blob } : s)));
  };

  const jump = async (i: number) => {
    const v = video.current;
    if (!v) return;
    v.pause();
    await seekTo(v, stops[i]!.atMs);
  };

  return (
    <div className="flex flex-col gap-4" data-testid="video-stop-editor">
      <div className="overflow-hidden rounded-3xl bg-black">
        <video ref={video} src={src} crossOrigin="anonymous" controls playsInline muted preload="auto" className="max-h-[55vh] w-full bg-black object-contain" />
      </div>
      <div className="relative h-8 rounded-full bg-muted" aria-label="Stops on the video" role="group">
        {stops.map((s, i) => (s.photo ? null : (
          <button
            key={s.key}
            type="button"
            onClick={() => void jump(i)}
            aria-label={`Go to ${s.name || defaultStopName(i)} at ${clock(s.atMs)}`}
            className="absolute top-1/2 grid size-7 -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full bg-foreground text-[11px] font-semibold text-background focus-visible:outline-2"
            style={{ left: `${Math.min(100, (s.atMs / durationMs) * 100)}%` }}
          >
            {i + 1}
          </button>
        )))}
      </div>
      <Button type="button" variant="outline" onClick={() => void add()} disabled={disabled || busy}>
        <Plus aria-hidden />
        Add stop here
      </Button>
      {words ? (
        <p role="alert" className="text-sm text-destructive">
          {words}
        </p>
      ) : null}
      {stops.length === 0 ? (
        <p className="text-sm text-muted-foreground">No stops yet. Play or drag the video to a place, then press Add stop here.</p>
      ) : (
        <ol className="flex flex-col gap-3" data-testid="video-stops">
          {stops.map((s, i) => (
            <Fragment key={s.key}>
            {addHere && i > 0 ? <li className="list-none">{addHere(i)}</li> : null}
            <li className={`flex gap-3 rounded-2xl border border-border/40 bg-card p-3 ${s.fresh ? "bg-accent ring-2 ring-primary" : ""}`} data-testid={s.photo ? "photo-stop" : undefined}>
              {/* eslint-disable-next-line @next/next/no-img-element -- a frame from the person's own video, or their own photo (object or signed URL) */}
              <img src={s.frame} alt="" className={`${s.photo ? "size-14" : "h-20 w-28"} shrink-0 rounded-xl bg-muted object-cover`} />
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="flex items-center gap-2">
                  {s.photo ? <Camera aria-hidden className="size-4 shrink-0 text-muted-foreground" /> : <MapPin aria-hidden className="size-4 shrink-0 text-muted-foreground" />}
                  <Input
                    value={s.name}
                    maxLength={PLACE_NAME_MAX}
                    placeholder={defaultStopName(i)}
                    aria-label={`Name of stop ${i + 1}`}
                    disabled={disabled}
                    onChange={(e) => onStops(stops.map((x, k) => (k === i ? { ...x, name: e.target.value, fresh: false } : x)))}
                  />
                </div>
                {s.fresh ? <span className="text-xs text-primary">New photo stop · tap to rename</span> : null}
                {s.photo ? (
                  <div className="flex items-center gap-1 text-xs text-muted-foreground">
                    <span>Photo stop</span>
                    <Button type="button" size="icon-sm" variant="ghost" aria-label={`Move stop ${i + 1} up`} disabled={disabled || i === 0} onClick={() => onStops(swap(stops, i, i - 1))}>
                      <ArrowUp />
                    </Button>
                    <Button type="button" size="icon-sm" variant="ghost" aria-label={`Move stop ${i + 1} down`} disabled={disabled || i === stops.length - 1} onClick={() => onStops(swap(stops, i, i + 1))}>
                      <ArrowDown />
                    </Button>
                    <Button type="button" size="icon-sm" variant="ghost" className="ml-auto" aria-label={`Remove stop ${i + 1}`} disabled={disabled} onClick={() => onStops(stops.filter((_, k) => k !== i))}>
                      <Trash2 />
                    </Button>
                  </div>
                ) : (
                <div className="flex items-center gap-1 text-xs text-muted-foreground">
                  <Button type="button" size="icon-sm" variant="ghost" aria-label={`Move stop ${i + 1} half a second earlier`} disabled={disabled || busy} onClick={() => void move(i, -500)}>
                    <ChevronLeft />
                  </Button>
                  <span className="tabular-nums">{clock(s.atMs)}</span>
                  <Button type="button" size="icon-sm" variant="ghost" aria-label={`Move stop ${i + 1} half a second later`} disabled={disabled || busy} onClick={() => void move(i, 500)}>
                    <ChevronRight />
                  </Button>
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="ghost"
                    className="ml-auto"
                    aria-label={`Remove stop ${i + 1}`}
                    disabled={disabled}
                    onClick={() => onStops(stops.filter((_, k) => k !== i))}
                  >
                    <Trash2 />
                  </Button>
                </div>
                )}
              </div>
            </li>
            </Fragment>
          ))}
          {addHere ? <li className="list-none">{addHere(stops.length)}</li> : null}
        </ol>
      )}
    </div>
  );
}
