"use client";

import type { KeyboardEvent } from "react";
import type { House } from "@/lib/self-mastery/palaces/house";

/**
 * The ULM House from above, as an SVG: the fallback where WebGL is missing, and a choice next to the 3D view. Same data as the scene. The place one
 * step back and one step forward are buttons; the rest are plain dots with their name as a <title>.
 */
export function FloorPlan({ house, at, onSelect }: { house: House; at: number; onSelect: (index: number) => void }) {
  const xs = house.rooms.flatMap((r) => [r.from[0], r.from[0] + r.size[0]]);
  const zs = house.rooms.flatMap((r) => [r.from[1], r.from[1] + r.size[1]]);
  const pad = 0.4;
  const minX = Math.min(...xs) - pad;
  const minZ = Math.min(...zs) - pad;
  const width = Math.max(...xs) - Math.min(...xs) + pad * 2;
  const height = Math.max(...zs) - Math.min(...zs) + pad * 2;
  const path = house.places.map((p) => `${p.at[0]},${p.at[1]}`).join(" ");

  const keyDown = (index: number) => (e: KeyboardEvent<SVGGElement>) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onSelect(index);
    }
  };

  return (
    <svg
      viewBox={`${minX} ${minZ} ${width} ${height}`}
      className="mx-auto block h-auto w-full max-w-[480px] select-none"
      role="group"
      aria-label="Floor plan"
      data-testid="floor-plan"
    >
      {house.rooms.map((room) => (
        <g key={room.key}>
          <rect x={room.from[0]} y={room.from[1]} width={room.size[0]} height={room.size[1]} fill={room.floor} />
          <text
            x={room.from[0] + room.size[0] / 2}
            y={room.from[1] + room.size[1] / 2}
            textAnchor="middle"
            dominantBaseline="middle"
            fontSize={0.55}
            fill="#000"
            opacity={0.35}
            aria-hidden="true"
          >
            {room.name}
          </text>
        </g>
      ))}
      <polyline points={path} fill="none" stroke="#000" strokeOpacity={0.2} strokeWidth={0.05} strokeDasharray="0.15 0.15" />
      {house.walls.map((wall, i) => (
        <line key={i} x1={wall.from[0]} y1={wall.from[1]} x2={wall.to[0]} y2={wall.to[1]} stroke="#2b2b2b" strokeWidth={0.14} strokeLinecap="square" />
      ))}
      {house.places.map((place, i) => {
        const current = i === at;
        const neighbour = i === at - 1 || i === at + 1;
        const r = current ? 0.42 : 0.3;
        const dot = (
          <>
            <title>{`${i + 1}. ${place.name}`}</title>
            {current ? <circle cx={place.at[0]} cy={place.at[1]} r={r + 0.16} fill="none" stroke="#f59e0b" strokeWidth={0.1} /> : null}
            <circle
              cx={place.at[0]}
              cy={place.at[1]}
              r={r}
              fill={current ? "#f59e0b" : neighbour ? "#fff7e0" : "#ffffff"}
              stroke={neighbour ? "#f59e0b" : "#2b2b2b"}
              strokeWidth={neighbour ? 0.09 : 0.04}
            />
            <text
              x={place.at[0]}
              y={place.at[1]}
              textAnchor="middle"
              dominantBaseline="central"
              fontSize={current ? 0.4 : 0.3}
              fontWeight={current ? 700 : 500}
              fill="#111"
              aria-hidden="true"
            >
              {i + 1}
            </text>
          </>
        );
        if (neighbour) {
          return (
            <g
              key={place.key}
              role="button"
              tabIndex={0}
              aria-label={`${i < at ? "Back to" : "On to"} place ${i + 1}: ${place.name}`}
              className="cursor-pointer outline-none [&:focus-visible>circle]:stroke-blue-600"
              data-testid={`plan-place-${i}`}
              onClick={() => onSelect(i)}
              onKeyDown={keyDown(i)}
            >
              {dot}
            </g>
          );
        }
        return (
          <g key={place.key} aria-current={current ? "location" : undefined} data-testid={`plan-place-${i}`}>
            {dot}
          </g>
        );
      })}
    </svg>
  );
}
