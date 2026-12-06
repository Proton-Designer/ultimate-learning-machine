"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Camera, Circle, MapPin, Square, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { saveVideoRoute } from "@/app/(app)/library/palaces/palace-actions";
import { runSave, type SaveProblem } from "@/lib/client/run-save";
import {
  ROUTE_NAME_MAX,
  VIDEO_LIMITS,
  checkStops,
  clock,
  defaultStopName,
  framePath,
  recorderFormat,
  slotFor,
  stopMessage,
  videoPath,
  videoTypeOf,
  type VideoType,
} from "@/lib/self-mastery/palaces/video-stops";
import { UploadError, captureFrame, uploadWalkFile, videoLength } from "@/lib/self-mastery/palaces/walk-files";
import { VideoStopEditor, newStopKey, type EditStop } from "./video-stop-editor";

export const WALK_TIPS = [
  "Walk slowly, phone at chest height, in the order you would walk the place.",
  "At each place, stop for 2 seconds with the object big in the frame, then tap Stop here.",
  "Turn the lights on. Pick places that look different from each other.",
  "10 to 20 stops is plenty. Keep the place as it is: the mess is what you remember.",
] as const;

type Stage =
  | { at: "intro" }
  | { at: "camera" }
  | { at: "recording"; startedAt: number }
  | { at: "review"; src: string; video: Blob; type: VideoType; durationMs: number };

/**
 * Records a walk: the rear camera, a big "Stop here" that keeps the time and the frame, a 2-minute limit. Or takes a video from the phone ("Upload a
 * video instead"). Then the same review for both: the video with its stops (names, times, frames), a name for the route, and Save, which uploads the
 * video and the frames to the person's own folder and saves the route.
 */
export function WalkRecorder({ userId }: { userId: string }) {
  const router = useRouter();
  const [stage, setStage] = useState<Stage>({ at: "intro" });
  const [stops, setStops] = useState<EditStop[]>([]);
  const [name, setName] = useState("");
  const [now, setNow] = useState(0);
  const [words, setWords] = useState<string | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [flash, setFlash] = useState(false);
  const live = useRef<HTMLVideoElement>(null);
  const stream = useRef<MediaStream | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const format = useRef<{ recorderType: string; type: VideoType } | null>(null);
  const stopsRef = useRef<EditStop[]>([]);
  useEffect(() => {
    stopsRef.current = stops;
  }, [stops]);

  const closeCamera = () => {
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
  };
  useEffect(() => () => closeCamera(), []);

  const openCamera = async () => {
    setWords(null);
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      return setWords("This browser can't record video. Use Upload a video instead, or open ULM in Safari or Chrome on your phone.");
    }
    format.current = recorderFormat((t) => MediaRecorder.isTypeSupported(t));
    if (!format.current) return setWords("This browser can't record a video ULM can play. Use Upload a video instead.");
    try {
      stream.current = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
        audio: false,
      });
    } catch {
      return setWords("ULM couldn't open the camera. Allow camera access for this site in your browser settings, then try again.");
    }
    setStage({ at: "camera" });
  };

  // the live picture follows the stream once the video element is on screen
  useEffect(() => {
    if ((stage.at === "camera" || stage.at === "recording") && live.current && stream.current && live.current.srcObject !== stream.current) {
      live.current.srcObject = stream.current;
      void live.current.play().catch(() => {});
    }
  }, [stage.at]);

  const start = () => {
    if (!stream.current || !format.current) return;
    chunks.current = [];
    setStops([]);
    const rec = new MediaRecorder(stream.current, { mimeType: format.current.recorderType, videoBitsPerSecond: VIDEO_LIMITS.bitsPerSecond });
    rec.ondataavailable = (e) => {
      if (e.data.size > 0) chunks.current.push(e.data);
    };
    recorder.current = rec;
    rec.start(1000);
    setNow(0);
    setStage({ at: "recording", startedAt: performance.now() });
  };

  const finish = () => {
    const rec = recorder.current;
    if (!rec || rec.state !== "recording" || stage.at !== "recording") return;
    const durationMs = Math.min(VIDEO_LIMITS.recordMs, Math.round(performance.now() - stage.startedAt));
    const type = format.current!.type;
    rec.onstop = () => {
      closeCamera();
      const video = new Blob(chunks.current, { type });
      const kept = stopsRef.current.filter((s) => s.atMs <= durationMs);
      setStops(kept);
      setStage({ at: "review", src: URL.createObjectURL(video), video, type, durationMs });
    };
    rec.stop();
  };

  // the clock, and the 2-minute limit
  useEffect(() => {
    if (stage.at !== "recording") return;
    const id = window.setInterval(() => {
      const t = performance.now() - stage.startedAt;
      setNow(t);
      if (t >= VIDEO_LIMITS.recordMs) finish();
    }, 250);
    return () => window.clearInterval(id);
  });

  const stopHere = async () => {
    if (stage.at !== "recording" || !live.current) return;
    setWords(null);
    const at = Math.round(performance.now() - stage.startedAt);
    const times = stopsRef.current.map((s) => s.atMs);
    if (slotFor(times, at, VIDEO_LIMITS.recordMs) === -1) return setWords("That stop is too close to the last one. Walk on a little first.");
    if (times.length >= VIDEO_LIMITS.maxStops) return setWords(`A walk holds at most ${VIDEO_LIMITS.maxStops} stops.`);
    setFlash(true);
    window.setTimeout(() => setFlash(false), 180);
    try {
      const blob = await captureFrame(live.current);
      const next = [...stopsRef.current, { key: newStopKey(), name: "", atMs: at, frame: URL.createObjectURL(blob), blob }];
      stopsRef.current = next;
      setStops(next);
    } catch {
      setWords("Couldn't keep that frame. Tap Stop here again.");
    }
  };

  const fromFile = async (file: File | undefined) => {
    setWords(null);
    if (!file) return;
    const type = videoTypeOf(file.type, file.name);
    if (!type) return setWords("That file isn't a video ULM can play (mp4, mov or webm).");
    if (file.size > VIDEO_LIMITS.bytes) return setWords("That video is over 50 MB. Record the walk in ULM instead: it keeps the file small.");
    const src = URL.createObjectURL(file);
    const durationMs = await videoLength(src);
    if (!durationMs) return setWords("ULM couldn't read how long that video is. Try another one, or record the walk in ULM.");
    if (durationMs > VIDEO_LIMITS.uploadMs) return setWords("That video is over 5 minutes. Use a shorter walk.");
    setStops([]);
    setStage({ at: "review", src, video: file, type, durationMs });
  };

  const save = async () => {
    if (stage.at !== "review") return;
    setWords(null);
    setProblem(null);
    const named = stops.map((s, i) => ({ ...s, name: s.name.trim() || defaultStopName(i) }));
    const bad = checkStops(named.map((s) => s.atMs), stage.durationMs);
    if (bad) return setWords(stopMessage(bad));
    if (!name.trim()) return setWords("Give the route a name, for example My apartment.");
    const key = crypto.randomUUID();
    setProgress(0);
    try {
      const total = stage.video.size + named.reduce((n, s) => n + (s.blob?.size ?? 0), 0);
      let sent = 0;
      await uploadWalkFile(videoPath(userId, key, stage.type), stage.video, stage.type, (p) => setProgress((p * stage.video.size) / total));
      sent = stage.video.size;
      for (const s of named) {
        if (!s.blob) continue;
        await uploadWalkFile(framePath(userId, key, s.atMs), s.blob, "image/jpeg");
        sent += s.blob.size;
        setProgress(sent / total);
      }
    } catch (error) {
      setProgress(null);
      return setWords(error instanceof UploadError ? error.message : "The upload stopped. Try again.");
    }
    const out = await runSave(() => saveVideoRoute({ name, key, type: stage.type, durationMs: stage.durationMs, stops: named.map((s) => ({ name: s.name, atMs: s.atMs })) }));
    setProgress(null);
    if (!out.ok) return setProblem({ failure: out.failure, message: out.message });
    if (!out.value.ok) return setWords(out.value.message);
    router.push(`/library/palaces/routes/${out.value.routeId}`);
  };

  const notice = (
    <>
      {words ? (
        <p role="alert" className="text-sm text-destructive">
          {words}
        </p>
      ) : null}
      {problem ? <SaveProblemNotice problem={problem} /> : null}
    </>
  );

  if (stage.at === "intro") {
    return (
      <div className="flex flex-col gap-5" data-testid="walk-recorder">
        <ul className="flex flex-col gap-2 rounded-3xl border border-border/40 bg-card p-5 text-sm">
          {WALK_TIPS.map((t) => (
            <li key={t} className="flex gap-2">
              <MapPin aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              {t}
            </li>
          ))}
        </ul>
        <Button type="button" size="lg" onClick={() => void openCamera()}>
          <Camera aria-hidden />
          Open the camera
        </Button>
        <label className="flex min-h-11 cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-border px-4 text-sm text-muted-foreground hover:text-foreground">
          <Upload aria-hidden className="size-4" />
          Upload a video instead
          <input type="file" accept="video/*" className="sr-only" onChange={(e) => void fromFile(e.target.files?.[0])} />
        </label>
        {notice}
      </div>
    );
  }

  if (stage.at === "camera" || stage.at === "recording") {
    const recording = stage.at === "recording";
    return (
      <div className="flex flex-col gap-4" data-testid="walk-camera">
        <div className="relative overflow-hidden rounded-3xl bg-black">
          <video ref={live} muted playsInline autoPlay className="max-h-[62vh] w-full object-cover" />
          {flash ? <div className="pointer-events-none absolute inset-0 bg-white/60" aria-hidden /> : null}
          {recording ? (
            <div className="absolute left-3 top-3 flex items-center gap-2 rounded-full bg-black/60 px-3 py-1 text-sm text-white" aria-live="off">
              <Circle aria-hidden className="size-3 fill-red-500 text-red-500" />
              <span className="tabular-nums">
                {clock(now)} / {clock(VIDEO_LIMITS.recordMs)}
              </span>
            </div>
          ) : null}
          {recording ? (
            <div className="absolute right-3 top-3 rounded-full bg-black/60 px-3 py-1 text-sm text-white" aria-live="polite">
              {stops.length} {stops.length === 1 ? "stop" : "stops"}
            </div>
          ) : null}
        </div>
        {recording ? (
          <div className="flex gap-3">
            <Button type="button" size="lg" className="h-16 flex-1 text-lg" onClick={() => void stopHere()}>
              <MapPin aria-hidden />
              Stop here
            </Button>
            <Button type="button" size="lg" variant="outline" className="h-16" onClick={finish} aria-label="Finish the walk">
              <Square aria-hidden />
              Done
            </Button>
          </div>
        ) : (
          <Button type="button" size="lg" className="h-16 text-lg" onClick={start}>
            <Circle aria-hidden className="fill-red-500 text-red-500" />
            Start recording
          </Button>
        )}
        {notice}
      </div>
    );
  }

  const saving = progress !== null;
  return (
    <div className="flex flex-col gap-5" data-testid="walk-review">
      <div className="flex flex-col gap-2">
        <Label htmlFor="walk-name">Name of the route</Label>
        <Input id="walk-name" value={name} maxLength={ROUTE_NAME_MAX} placeholder="My apartment" onChange={(e) => setName(e.target.value)} disabled={saving} />
      </div>
      <p className="text-sm text-muted-foreground">
        Name each stop with the object you see, like &quot;the fridge&quot;. A late tap? Move it half a second with the arrows, or add a stop while the video
        is paused on the right frame.
      </p>
      <VideoStopEditor src={stage.src} durationMs={stage.durationMs} stops={stops} onStops={setStops} disabled={saving} />
      <div className="flex flex-col gap-2">
        <Button type="button" size="lg" onClick={() => void save()} disabled={saving || stops.length === 0}>
          {saving ? `Uploading… ${Math.round((progress ?? 0) * 100)}%` : "Save route"}
        </Button>
        {saving ? <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden><div className="h-full bg-foreground transition-[width]" style={{ width: `${Math.round((progress ?? 0) * 100)}%` }} /></div> : null}
        <Button
          type="button"
          variant="ghost"
          disabled={saving}
          onClick={() => {
            setStops([]);
            setStage({ at: "intro" });
          }}
        >
          Start over
        </Button>
      </div>
      {notice}
    </div>
  );
}
