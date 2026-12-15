"use client";

import { useRef, useState } from "react";
import { Camera, ImagePlus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { addPhotoStopsAction } from "@/app/(app)/library/palaces/palace-actions";
import { runSave } from "@/lib/client/run-save";
import { PHOTO_LIMITS, photoPath } from "@/lib/self-mastery/palaces/photo-stops";
import { PhotoError, downscalePhoto, isImageFile } from "@/lib/self-mastery/palaces/photo-files";
import { UploadError, uploadWalkFile } from "@/lib/self-mastery/palaces/walk-files";

/** A stop just made from a photo: its saved id and name, and the scaled photo to show (an object URL) until the page is loaded again. */
export interface NewPhotoStop {
  id: string;
  name: string;
  photo: string;
}

/**
 * Photo stops for one route: each picked photo is scaled down in the browser, uploaded to the person's own photos folder, then added to the route
 * right after `afterPlaceId` (null: at the start) in one server call. `room` is how many places the route still takes.
 */
export function usePhotoStops({ routeId, userId, room }: { routeId: string; userId: string; room: number }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [words, setWords] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const add = async (files: readonly File[], afterPlaceId: string | null): Promise<NewPhotoStop[] | null> => {
    setWords(null);
    setNote(null);
    const pictures = files.filter(isImageFile);
    if (pictures.length === 0) {
      setWords(files.length > 0 ? "That isn't a photo. Pick a picture." : null);
      return null;
    }
    if (room <= 0) {
      setWords("This route already holds as many places as it can.");
      return null;
    }
    const take = pictures.slice(0, Math.min(room, PHOTO_LIMITS.perAdd));
    const made: { key: string; url: string }[] = [];
    try {
      for (let i = 0; i < take.length; i++) {
        setBusy(take.length > 1 ? `Adding photo ${i + 1} of ${take.length}…` : "Adding the photo…");
        const blob = await downscalePhoto(take[i]!);
        const key = crypto.randomUUID();
        await uploadWalkFile(photoPath(userId, key), blob, "image/jpeg");
        made.push({ key, url: URL.createObjectURL(blob) });
      }
    } catch (error) {
      setBusy(null);
      made.forEach((m) => URL.revokeObjectURL(m.url));
      setWords(error instanceof PhotoError || error instanceof UploadError ? error.message : "A photo didn't upload. Try again.");
      return null;
    }
    setBusy("Saving…");
    const out = await runSave(() =>
      addPhotoStopsAction(
        routeId,
        afterPlaceId,
        made.map((m) => m.key),
      ),
    );
    setBusy(null);
    if (!out.ok || !out.value.ok) {
      made.forEach((m) => URL.revokeObjectURL(m.url));
      setWords(!out.ok ? out.message : out.value.ok ? null : out.value.message);
      return null;
    }
    const skipped = pictures.length - take.length;
    setNote(
      `${take.length === 1 ? "Photo stop added" : `${take.length} photo stops added`}. Tap a name to rename it.${skipped > 0 ? ` ${skipped} more didn't fit: a route holds a limited number of places, and ${PHOTO_LIMITS.perAdd} photos go in at a time.` : ""}`,
    );
    return out.value.places.map((p, i) => ({ id: p.id, name: p.name, photo: made[i]!.url }));
  };

  return { add, busy, words, note };
}

/** The two hidden file inputs (camera, and photos from the library) behind "Take a photo" and "Choose photos". */
function usePickers(onFiles: (files: File[]) => void) {
  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);
  const take = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length > 0) onFiles(files);
  };
  const inputs = (
    <>
      <input ref={camera} type="file" accept="image/*" capture="environment" className="hidden" data-testid="photo-camera-input" onChange={take} />
      <input ref={library} type="file" accept="image/*" multiple className="hidden" data-testid="photo-library-input" onChange={take} />
    </>
  );
  return { inputs, openCamera: () => camera.current?.click(), openLibrary: () => library.current?.click() };
}

/** The dashed "+ Add a stop here" pill between two stops (and after the last). Pressed, it offers "Take a photo" and "Choose photos". */
export function AddStopHere({ onFiles, disabled = false, label }: { onFiles: (files: File[]) => void; disabled?: boolean; label: string }) {
  const [open, setOpen] = useState(false);
  const { inputs, openCamera, openLibrary } = usePickers((files) => {
    setOpen(false);
    onFiles(files);
  });
  return (
    <div className="flex flex-col items-center gap-2 py-0.5">
      {inputs}
      {open ? (
        <div className="flex flex-wrap items-center justify-center gap-2" role="group" aria-label={label}>
          <Button type="button" size="sm" onClick={openCamera} disabled={disabled}>
            <Camera aria-hidden />
            Take a photo
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={openLibrary} disabled={disabled}>
            <ImagePlus aria-hidden />
            Choose photos
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
            Cancel
          </Button>
        </div>
      ) : (
        <button
          type="button"
          aria-label={label}
          disabled={disabled}
          onClick={() => setOpen(true)}
          className="inline-flex min-h-8 items-center gap-1 rounded-full border border-dashed border-border px-3 text-xs text-muted-foreground transition-colors hover:border-primary hover:text-foreground disabled:opacity-50 max-sm:min-h-11"
        >
          <Plus aria-hidden className="size-3.5" />
          Add a stop here
        </button>
      )}
    </div>
  );
}

/** The bar under a route's stops: "Take a photo" (primary) and "Choose photos", each adding stops at the end of the route. */
export function PhotoBar({ onFiles, disabled = false, busy, words, note }: { onFiles: (files: File[]) => void; disabled?: boolean; busy: string | null; words: string | null; note: string | null }) {
  const { inputs, openCamera, openLibrary } = usePickers(onFiles);
  return (
    <div className="sticky bottom-3 z-10 flex flex-col gap-2 rounded-3xl border border-border/40 bg-card p-3 shadow-lg" data-testid="photo-bar">
      {inputs}
      <div className="grid grid-cols-2 gap-2">
        <Button type="button" onClick={openCamera} disabled={disabled || busy !== null}>
          <Camera aria-hidden />
          Take a photo
        </Button>
        <Button type="button" variant="outline" onClick={openLibrary} disabled={disabled || busy !== null}>
          <ImagePlus aria-hidden />
          Choose photos
        </Button>
      </div>
      {busy ? (
        <p className="text-center text-xs text-muted-foreground" role="status">
          {busy}
        </p>
      ) : words ? (
        <p className="text-center text-xs text-destructive" role="alert">
          {words}
        </p>
      ) : note ? (
        <p className="text-center text-xs text-muted-foreground" role="status">
          {note}
        </p>
      ) : (
        <p className="text-center text-xs text-muted-foreground">Add a stop from a photo. To put it between two stops, press Add a stop here.</p>
      )}
    </div>
  );
}
