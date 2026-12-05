"use client";

import dynamic from "next/dynamic";
import { useState, useSyncExternalStore } from "react";
import type { HouseViewProps } from "@/lib/self-mastery/palaces/house";
import { FloorPlan } from "./house/floor-plan";

/**
 * The ONE component every house screen (tour, walk, recall) uses to show the ULM House: the 3D scene where WebGL works (with a "Floor plan" choice),
 * the 2D floor plan where it does not, and under either the card of the place being looked at.
 *
 * three.js is loaded only here, through next/dynamic, so no other page carries it (see __tests__/three-bundle-guard.test.ts). This view binds no
 * global keys: the screens own the arrow keys. Taps on the glowing places (3D) or the next/previous dots (plan) call onSelect.
 */
const HouseScene = dynamic(() => import("./house/scene"), {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse bg-muted" aria-hidden="true" />,
});

let webglCache: boolean | null = null;

/** Whether this browser can draw WebGL. Checked once; false on the server and on the first paint (hydration). */
function canUseWebGL(): boolean {
  if (webglCache !== null) return webglCache;
  try {
    const canvas = document.createElement("canvas");
    webglCache = !!(canvas.getContext("webgl2") ?? canvas.getContext("webgl"));
  } catch {
    webglCache = false;
  }
  return webglCache;
}

const noSubscribe = () => () => {};

export function HouseView({ house, at, cards, onSelect, label }: HouseViewProps) {
  const webgl = useSyncExternalStore(noSubscribe, canUseWebGL, () => false);
  const [mode, setMode] = useState<"3d" | "plan">("3d");
  const show3d = webgl && mode === "3d";
  const place = house.places[at];
  const room = house.rooms.find((r) => r.key === place?.room);
  const card = cards[at] ?? null;

  return (
    <section aria-label={label} className="flex flex-col gap-3" data-testid="house-view">
      {webgl ? (
        <div className="flex justify-end">
          <div role="group" aria-label="View" className="inline-flex rounded-full border border-border/60 p-0.5 text-xs">
            {(["3d", "plan"] as const).map((m) => (
              <button
                key={m}
                type="button"
                aria-pressed={mode === m}
                onClick={() => setMode(m)}
                className={`rounded-full px-3 py-1 ${mode === m ? "bg-foreground text-background" : "text-muted-foreground"}`}
              >
                {m === "3d" ? "3D" : "Floor plan"}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {show3d ? (
        <div className="relative h-[55vh] max-h-[480px] min-h-[260px] w-full overflow-hidden rounded-3xl" data-testid="house-3d">
          <HouseScene house={house} at={at} cards={cards} onSelect={onSelect} label={label} />
        </div>
      ) : (
        <div className="rounded-3xl bg-card p-2">
          <FloorPlan house={house} at={at} onSelect={onSelect} />
        </div>
      )}

      <div aria-live="polite" className="flex flex-col gap-1 rounded-3xl border border-border/40 bg-card p-5" data-testid="house-card">
        <span className="text-xs uppercase tracking-wide text-muted-foreground">
          {room?.name} · place {at + 1} of {house.places.length}
        </span>
        <h2 className="text-2xl font-semibold">{place?.name}</h2>
        {card ? (
          card.hidden ? (
            <p className="text-lg" data-testid="house-card-title">
              ?
            </p>
          ) : (
            <>
              <p className="text-lg" data-testid="house-card-title">
                {card.title}
              </p>
              {card.lines.map((line, i) => (
                <p key={i} className="text-sm text-muted-foreground">
                  {line}
                </p>
              ))}
            </>
          )
        ) : null}
      </div>
    </section>
  );
}
