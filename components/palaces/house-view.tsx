"use client";

import type { HouseViewProps } from "@/lib/self-mastery/palaces/house";

/**
 * The ONE component every house screen (tour, walk, recall) uses to show the ULM House. This is a STAND-IN: a plain list that shows the place being
 * looked at and its card. It is replaced by the 3D scene (with a 2D floor plan where WebGL is missing); its props (HouseViewProps) do not change.
 */
export function HouseView({ house, at, cards, onSelect, label }: HouseViewProps) {
  const place = house.places[at];
  const card = cards[at] ?? null;
  return (
    <section aria-label={label} className="flex flex-col gap-3 rounded-3xl border border-border/40 bg-card p-6" data-testid="house-view">
      <span className="text-xs uppercase tracking-wide text-muted-foreground">
        {house.rooms.find((r) => r.key === place?.room)?.name} · place {at + 1} of {house.places.length}
      </span>
      <h2 className="text-2xl font-semibold">{place?.name}</h2>
      {card ? (
        <div className="flex flex-col gap-1" data-testid="house-card">
          <p className="text-lg">{card.title}</p>
          {card.hidden ? null : card.lines.map((line, i) => <p key={i} className="text-sm text-muted-foreground">{line}</p>)}
        </div>
      ) : null}
      <div className="flex gap-2">
        <button type="button" className="text-sm underline" disabled={at === 0} onClick={() => onSelect(at - 1)}>
          Previous place
        </button>
        <button type="button" className="text-sm underline" disabled={at === house.places.length - 1} onClick={() => onSelect(at + 1)}>
          Next place
        </button>
      </div>
    </section>
  );
}
