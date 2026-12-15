"use client";

import { useEffect, useRef, useState } from "react";
import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { segmentTo } from "@/lib/self-mastery/palaces/video-stops";
import { seekTo } from "@/lib/self-mastery/palaces/walk-files";

export interface VideoCard {
  place: string;
  title: string;
  lines: string[];
  /** recall: the item stays hidden ("?") until shown */
  hidden?: boolean;
}

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

/**
 * A recorded walk on the walk and recall screens. When the stop changes, the video walks there: from the last stop when the new one is the next part of
 * the walk, otherwise from a moment before the stop. It pauses on the stop, with the item's card over the frame. Silent; with reduced motion it jumps.
 */
export function VideoView({ src, times, at, card, label }: { src: string; times: readonly number[]; at: number; card: VideoCard | null; label: string }) {
  const video = useRef<HTMLVideoElement>(null);
  const lastMs = useRef<number | null>(null);
  const run = useRef(0);
  const [moving, setMoving] = useState(false);
  const [failed, setFailed] = useState(false);
  const toMs = times[at] ?? 0;

  const goTo = async (fromMs: number | null, to: number) => {
    const v = video.current;
    if (!v) return;
    const mine = ++run.current;
    const seg = reducedMotion() ? { from: to, to } : segmentTo(fromMs, to);
    v.pause();
    await seekTo(v, seg.from);
    if (mine !== run.current) return;
    if (seg.to - seg.from < 50) return;
    setMoving(true);
    try {
      await v.play();
    } catch {
      await seekTo(v, to);
      if (mine === run.current) setMoving(false);
      return;
    }
    const watch = () => {
      if (mine !== run.current) return;
      if (v.currentTime * 1000 >= seg.to - 40 || v.ended) {
        v.pause();
        void seekTo(v, seg.to).then(() => mine === run.current && setMoving(false));
        return;
      }
      requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
  };

  useEffect(() => {
    const from = lastMs.current;
    lastMs.current = toMs;
    void goTo(from, toMs);
    // goTo reads only refs; the walk moves only when the stop changes
  }, [toMs, src]);

  useEffect(() => () => void (run.current += 1), []);

  return (
    <section aria-label={label} className="relative overflow-hidden rounded-3xl bg-black" data-testid="video-view">
      <video
        ref={video}
        src={src}
        crossOrigin="anonymous"
        muted
        playsInline
        preload="auto"
        className="max-h-[62vh] min-h-[260px] w-full object-cover"
        onError={() => setFailed(true)}
        aria-hidden="true"
      />
      {failed ? (
        <p className="absolute inset-x-0 top-0 bg-black/70 p-3 text-sm text-white" role="alert">
          The video didn&apos;t load. Reload the page; the link to it lasts an hour.
        </p>
      ) : null}
      <Button
        type="button"
        size="icon-sm"
        variant="secondary"
        className="absolute right-3 top-3 opacity-80"
        aria-label="Walk to this place again"
        disabled={moving}
        onClick={() => void goTo(null, toMs)}
      >
        <RotateCcw />
      </Button>
      {card ? <StopCard at={at} card={card} faded={moving} /> : null}
    </section>
  );
}

/** The item's card over a stop's picture (a video frame or a photo): place, then the item and its lines, or "?" while hidden. */
export function StopCard({ at, card, faded = false }: { at: number; card: VideoCard; faded?: boolean }) {
  return (
    <div
      aria-live="polite"
      className={`absolute inset-x-0 bottom-0 flex flex-col gap-1 bg-gradient-to-t from-black/90 via-black/70 to-transparent p-5 pt-12 text-white transition-opacity ${faded ? "opacity-0" : "opacity-100"}`}
      data-testid="video-card"
    >
      <span className="text-xs uppercase tracking-wide text-white/70">
        Place {at + 1} · {card.place}
      </span>
      {card.hidden ? (
        <p className="text-2xl font-semibold" data-testid="video-card-title">
          ?
        </p>
      ) : (
        <>
          <p className="text-2xl font-semibold [overflow-wrap:anywhere]" data-testid="video-card-title">
            {card.title}
          </p>
          {card.lines.map((line, i) => (
            <p key={i} className="text-sm text-white/80 [overflow-wrap:anywhere]">
              {line}
            </p>
          ))}
        </>
      )}
    </div>
  );
}
