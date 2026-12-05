"use client";

/**
 * The ULM House in 3D. Loaded ONLY through next/dynamic from components/palaces/house-view.tsx, so three.js stays out of every other page's bundle
 * (components/palaces/__tests__/three-bundle-guard.test.ts checks this).
 *
 * Built for phones: no shadows, no model files (every object is made of simple shapes from house.ts), dpr capped at 2, and frameloop "demand": a
 * frame is drawn only while the camera glides, the neighbours pulse, or the view is dragged.
 */

import { Canvas, useFrame, useThree, type ThreeEvent } from "@react-three/fiber";
import { useEffect, useMemo, useRef, type MutableRefObject, type PointerEvent as ReactPointerEvent } from "react";
import * as THREE from "three";
import { lookAtFor, railBetween, standFor, type HousePlace, type HouseViewProps, type Part, type Vec3 } from "@/lib/self-mastery/palaces/house";
import { easeInOut, lerpAngle, pitchTo, pointAlong, wallFaces, yawTo } from "@/lib/self-mastery/palaces/house-motion";

const GLIDE_SECONDS = 1.2;
/** How far a mouse drag may turn the view, each way. */
const MAX_LOOK = (60 * Math.PI) / 180;
/** Pixels of mouse movement per radian of drag look. */
const DRAG_PIXELS_PER_RADIAN = 300;
const GLOW = new THREE.Color("#ffcc66");
/** Pulse frames per second: enough to look smooth, cheap on a phone. */
const PULSE_FPS = 24;

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;

/** Unit shapes, scaled per part to its size: one geometry of each kind for the whole house. */
function useUnitGeometries() {
  const geometries = useMemo(
    () => ({
      box: new THREE.BoxGeometry(1, 1, 1),
      cylinder: new THREE.CylinderGeometry(0.5, 0.5, 1, 24),
      sphere: new THREE.SphereGeometry(0.5, 24, 16),
      cone: new THREE.ConeGeometry(0.5, 1, 24),
    }),
    [],
  );
  useEffect(() => () => Object.values(geometries).forEach((g) => g.dispose()), [geometries]);
  return geometries;
}

type Geometries = ReturnType<typeof useUnitGeometries>;

function PartMesh({ part, geometries, glowRef }: { part: Part; geometries: Geometries; glowRef: MutableRefObject<THREE.MeshStandardMaterial[]> }) {
  const opacity = part.opacity ?? 1;
  return (
    <mesh geometry={geometries[part.shape]} position={part.at as [number, number, number]} scale={part.size as [number, number, number]}>
      <meshStandardMaterial
        ref={(m: THREE.MeshStandardMaterial | null) => {
          if (m && !glowRef.current.includes(m)) glowRef.current.push(m);
        }}
        color={part.color}
        transparent={opacity < 1}
        opacity={opacity}
        depthWrite={opacity >= 1}
        emissive={GLOW}
        emissiveIntensity={0}
      />
    </mesh>
  );
}

function PlaceModel({
  place,
  index,
  geometries,
  tappable,
  onTap,
  materialsRef,
}: {
  place: HousePlace;
  index: number;
  geometries: Geometries;
  tappable: boolean;
  onTap: (index: number) => void;
  materialsRef: MutableRefObject<THREE.MeshStandardMaterial[][]>;
}) {
  const own = useRef<THREE.MeshStandardMaterial[]>([]);
  useEffect(() => {
    materialsRef.current[index] = own.current;
  }, [materialsRef, index]);
  const gl = useThree((s) => s.gl);
  return (
    <group
      position={[place.at[0], 0, place.at[1]]}
      onClick={(e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        // A drag to look around is not a tap.
        if (tappable && e.delta < 8) onTap(index);
      }}
      onPointerOver={(e: ThreeEvent<PointerEvent>) => {
        if (!tappable) return;
        e.stopPropagation();
        gl.domElement.style.setProperty("cursor", "pointer");
      }}
      onPointerOut={() => {
        gl.domElement.style.removeProperty("cursor");
      }}
    >
      {place.parts.map((part, i) => (
        <PartMesh key={i} part={part} geometries={geometries} glowRef={own} />
      ))}
    </group>
  );
}

interface Glide {
  rail: Vec3[];
  started: number | null;
  fromYaw: number;
  fromPitch: number;
  target: Vec3;
}

/** Moves the camera: stands at the current place, glides along the rail when `at` changes, adds the mouse-drag look offset. */
function CameraRig({ house, at, lookRef }: { house: HouseViewProps["house"]; at: number; lookRef: MutableRefObject<number> }) {
  const camera = useThree((s) => s.camera);
  const invalidate = useThree((s) => s.invalidate);
  const previous = useRef<number | null>(null);
  const glide = useRef<Glide | null>(null);
  const pose = useRef({ position: standFor(house, at), yaw: 0, pitch: 0 });

  useEffect(() => {
    const target = lookAtFor(house, at);
    const from = previous.current;
    previous.current = at;
    if (from === null || from === at || reducedMotion()) {
      const position = standFor(house, at);
      pose.current = { position, yaw: yawTo(position, target), pitch: pitchTo(position, target) };
      glide.current = null;
    } else {
      glide.current = { rail: railBetween(house, from, at), started: null, fromYaw: pose.current.yaw, fromPitch: pose.current.pitch, target };
    }
    // The drag look springs back on every move.
    lookRef.current = 0;
    invalidate();
  }, [house, at, invalidate, lookRef]);

  useFrame((state) => {
    const g = glide.current;
    if (g) {
      const now = state.clock.getElapsedTime();
      if (g.started === null) g.started = now;
      const t = Math.min(1, (now - g.started) / GLIDE_SECONDS);
      const eased = easeInOut(t);
      const position = pointAlong(g.rail, eased);
      pose.current = {
        position,
        yaw: lerpAngle(g.fromYaw, yawTo(position, g.target), eased),
        pitch: g.fromPitch + (pitchTo(position, g.target) - g.fromPitch) * eased,
      };
      if (t >= 1) glide.current = null;
      else invalidate();
    }
    const { position, yaw, pitch } = pose.current;
    camera.position.set(position[0], position[1], position[2]);
    
    camera.rotation.set(pitch, yaw + lookRef.current, 0, "YXZ");
  });
  return null;
}

/** Soft emissive pulse on the places one step back and one step forward. */
function Pulse({ at, materialsRef }: { at: number; materialsRef: MutableRefObject<THREE.MeshStandardMaterial[][]> }) {
  const invalidate = useThree((s) => s.invalidate);
  const still = useMemo(() => reducedMotion(), []);
  useEffect(() => {
    if (still) {
      invalidate();
      return;
    }
    const timer = window.setInterval(() => invalidate(), 1000 / PULSE_FPS);
    return () => window.clearInterval(timer);
  }, [still, invalidate]);
  useFrame((state) => {
    const level = still ? 0.35 : 0.25 + 0.2 * Math.sin(state.clock.getElapsedTime() * 3);
    materialsRef.current.forEach((list, i) => {
      const glowing = i === at - 1 || i === at + 1;
      for (const m of list ?? []) m.emissiveIntensity = glowing ? level : 0;
    });
  });
  return null;
}

function House({ house, at, onSelect, lookRef }: Pick<HouseViewProps, "house" | "at" | "onSelect"> & { lookRef: MutableRefObject<number> }) {
  const geometries = useUnitGeometries();
  const faces = useMemo(() => wallFaces(house), [house]);
  const materialsRef = useRef<THREE.MeshStandardMaterial[][]>([]);
  const select = useRef(onSelect);
  useEffect(() => {
    select.current = onSelect;
  }, [onSelect]);
  return (
    <>
      <color attach="background" args={["#1d2027"]} />
      <ambientLight intensity={0.75} />
      <directionalLight position={[8, 12, 5]} intensity={1.4} />
      {house.rooms.map((room) => (
        <mesh key={room.key} rotation={[-Math.PI / 2, 0, 0]} position={[room.from[0] + room.size[0] / 2, 0, room.from[1] + room.size[1] / 2]}>
          <planeGeometry args={[room.size[0], room.size[1]]} />
          <meshStandardMaterial color={room.floor} />
        </mesh>
      ))}
      {faces.map((face, i) => (
        <mesh key={i} position={face.centre as [number, number, number]} rotation={[0, face.turn, 0]}>
          <boxGeometry args={[face.length, face.height, face.thickness]} />
          <meshStandardMaterial color={face.color} />
        </mesh>
      ))}
      {house.places.map((place, i) => (
        <PlaceModel
          key={place.key}
          place={place}
          index={i}
          geometries={geometries}
          tappable={i === at - 1 || i === at + 1}
          onTap={(index) => select.current(index)}
          materialsRef={materialsRef}
        />
      ))}
      <CameraRig house={house} at={at} lookRef={lookRef} />
      <Pulse at={at} materialsRef={materialsRef} />
    </>
  );
}

/** Mouse drag on a laptop turns the view left/right (up to about 60°); it springs back on the next move. Touch is left alone. */
function useDragLook(lookRef: MutableRefObject<number>, redrawRef: MutableRefObject<(() => void) | null>) {
  const drag = useRef<{ x: number; base: number } | null>(null);
  return {
    onPointerDown: (e: ReactPointerEvent) => {
      if (e.pointerType === "mouse") drag.current = { x: e.clientX, base: lookRef.current };
    },
    onPointerMove: (e: ReactPointerEvent) => {
      const d = drag.current;
      if (!d) return;
      const turn = d.base + (e.clientX - d.x) / DRAG_PIXELS_PER_RADIAN;
      lookRef.current = Math.max(-MAX_LOOK, Math.min(MAX_LOOK, turn));
      redrawRef.current?.();
    },
    onPointerUp: () => {
      drag.current = null;
    },
    onPointerLeave: () => {
      drag.current = null;
    },
  };
}

function Redraw({ redrawRef }: { redrawRef: MutableRefObject<(() => void) | null> }) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    redrawRef.current = () => invalidate();
    return () => {
      redrawRef.current = null;
    };
  }, [invalidate, redrawRef]);
  return null;
}

export default function HouseScene({ house, at, onSelect, label }: HouseViewProps) {
  const lookRef = useRef(0);
  const redrawRef = useRef<(() => void) | null>(null);
  const dragLook = useDragLook(lookRef, redrawRef);
  const start = standFor(house, at);
  return (
    <Canvas
      role="img"
      aria-label={label}
      dpr={[1, 2]}
      frameloop="demand"
      shadows={false}
      camera={{ fov: 70, near: 0.05, far: 60, position: [start[0], start[1], start[2]] }}
      style={{ touchAction: "pan-y" }}
      {...dragLook}
    >
      <House house={house} at={at} onSelect={onSelect} lookRef={lookRef} />
      <Redraw redrawRef={redrawRef} />
    </Canvas>
  );
}
