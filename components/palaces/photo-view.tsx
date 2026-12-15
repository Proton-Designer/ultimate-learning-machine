"use client";

import { useState } from "react";
import { StopCard, type VideoCard } from "./video-view";

/**
 * A photo stop on the walk and recall screens: the person's own photo of the place (a signed link), with the item's card over it, the same way a
 * recorded walk shows a stop's frame. `card` null shows the photo alone.
 */
export function PhotoView({ src, at, card, label }: { src: string; at: number; card: VideoCard | null; label: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <section aria-label={label} className="relative overflow-hidden rounded-3xl bg-black" data-testid="photo-view">
      {/* eslint-disable-next-line @next/next/no-img-element -- the person's own photo, behind a signed link */}
      <img src={src} alt="" className="max-h-[62vh] min-h-[260px] w-full object-cover" onError={() => setFailed(true)} data-testid="photo-view-image" />
      {failed ? (
        <p className="absolute inset-x-0 top-0 bg-black/70 p-3 text-sm text-white" role="alert">
          The photo didn&apos;t load. Reload the page; the link to it lasts an hour.
        </p>
      ) : null}
      {card ? <StopCard at={at} card={card} /> : null}
    </section>
  );
}
