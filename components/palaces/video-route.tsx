"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Castle, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { removeRoute, saveVideoStopsAction } from "@/app/(app)/library/palaces/palace-actions";
import { runSave, type SaveProblem } from "@/lib/client/run-save";
import { ROUTE_NAME_MAX, VIDEO_LIMITS, checkStops, defaultStopName, framePath, stopMessage } from "@/lib/self-mastery/palaces/video-stops";
import { UploadError, uploadWalkFile } from "@/lib/self-mastery/palaces/walk-files";
import { anchorBefore } from "@/lib/self-mastery/palaces/photo-stops";
import { VideoStopEditor, type EditStop } from "./video-stop-editor";
import { AddStopHere, PhotoBar, usePhotoStops } from "./photo-stop-adder";

export interface VideoRouteInfo {
  id: string;
  name: string;
  userId: string;
  key: string;
  src: string;
  durationMs: number;
  stops: EditStop[];
}

/** One of the person's video routes: the video with its stops to rename, move, add or remove, and Save; or remove the whole route. */
export function VideoRoute({ route }: { route: VideoRouteInfo }) {
  const router = useRouter();
  const [name, setName] = useState(route.name);
  const [stops, setStops] = useState<EditStop[]>(route.stops);
  const [busy, setBusy] = useState<"saving" | "removing" | null>(null);
  const [words, setWords] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const room = VIDEO_LIMITS.maxStops - stops.length;
  const photos = usePhotoStops({ routeId: route.id, userId: route.userId, room });

  const addPhotos = async (files: File[], index: number) => {
    const added = await photos.add(files, anchorBefore(stops, index));
    if (!added) return;
    const made: EditStop[] = added.map((p) => ({ key: p.id, id: p.id, name: p.name, atMs: 0, frame: p.photo, photo: true, fresh: true }));
    setStops((cur) => [...cur.slice(0, index).map((x) => ({ ...x, fresh: false })), ...made, ...cur.slice(index).map((x) => ({ ...x, fresh: false }))]);
  };
  const addHere = (index: number) => (
    <AddStopHere
      label={index >= stops.length ? "Add a stop after the last stop" : `Add a stop between stop ${index} and stop ${index + 1}`}
      disabled={busy !== null || photos.busy !== null || room <= 0}
      onFiles={(f) => void addPhotos(f, index)}
    />
  );

  const save = async () => {
    setWords(null);
    setProblem(null);
    setSaved(false);
    const named = stops.map((s, i) => ({ ...s, name: s.name.trim() || defaultStopName(i) }));
    const timed = named.filter((s) => !s.photo);
    const bad = timed.length > 0 ? checkStops(timed.map((s) => s.atMs), route.durationMs) : null;
    if (bad) return setWords(stopMessage(bad));
    setBusy("saving");
    try {
      for (const s of timed) if (s.blob) await uploadWalkFile(framePath(route.userId, route.key, s.atMs), s.blob, "image/jpeg");
    } catch (error) {
      setBusy(null);
      return setWords(error instanceof UploadError ? error.message : "A frame didn't upload. Try again.");
    }
    const out = await runSave(() => saveVideoStopsAction(route.id, name, named.map((s) => ({ id: s.id, name: s.name, atMs: s.photo ? null : s.atMs }))));
    setBusy(null);
    if (!out.ok) return setProblem({ failure: out.failure, message: out.message });
    if (!out.value.ok) return setWords(out.value.message);
    setStops(named.map((s) => ({ ...s, blob: undefined, fresh: false })));
    setSaved(true);
    router.refresh();
  };

  const remove = async () => {
    setBusy("removing");
    setWords(null);
    setProblem(null);
    const out = await runSave(() => removeRoute(route.id), { messages: { timeout: "ULM didn't answer in time. The route may not have been removed. Check, then try again." } });
    setBusy(null);
    setConfirmRemove(false);
    if (!out.ok) return setProblem({ failure: out.failure, message: out.message });
    if (!out.value.ok) return setWords(out.value.message);
    router.push("/library/palaces");
    router.refresh();
  };

  return (
    <div className="flex flex-col gap-6" data-testid="video-route">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="video-route-name">Route name</Label>
        <Input id="video-route-name" value={name} maxLength={ROUTE_NAME_MAX} onChange={(e) => setName(e.target.value)} disabled={busy !== null} />
      </div>
      <VideoStopEditor src={route.src} durationMs={route.durationMs} stops={stops} onStops={(s) => (setStops(s), setSaved(false))} disabled={busy !== null} addHere={addHere} />
      <PhotoBar onFiles={(f) => void addPhotos(f, stops.length)} disabled={busy !== null || room <= 0} busy={photos.busy} words={photos.words} note={photos.note} />
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" onClick={() => void save()} disabled={busy !== null || stops.length === 0}>
          {busy === "saving" ? "Saving…" : "Save stops"}
        </Button>
        <Button asChild variant="outline">
          <Link href="/library/palaces/new">
            <Castle aria-hidden />
            Build a palace
          </Link>
        </Button>
        {saved ? (
          <span className="text-sm text-muted-foreground" role="status">
            Saved.
          </span>
        ) : null}
      </div>
      {words ? (
        <p role="alert" className="text-sm text-destructive">
          {words}
        </p>
      ) : null}
      {problem ? <SaveProblemNotice problem={problem} /> : null}
      <div className="border-t border-border/40 pt-4">
        {confirmRemove ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm">Remove this route and its video?</span>
            <Button type="button" variant="destructive" size="sm" onClick={() => void remove()} disabled={busy !== null}>
              {busy === "removing" ? "Removing…" : "Remove"}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmRemove(false)}>
              Keep it
            </Button>
          </div>
        ) : (
          <Button type="button" variant="ghost" size="sm" onClick={() => setConfirmRemove(true)}>
            <Trash2 aria-hidden />
            Remove route
          </Button>
        )}
      </div>
    </div>
  );
}
