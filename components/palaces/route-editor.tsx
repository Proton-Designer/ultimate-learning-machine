"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { removeRoute, saveRoute } from "@/app/(app)/library/palaces/palace-actions";
import { runSave, type SaveProblem } from "@/lib/client/run-save";
import { useOnline } from "@/lib/client/use-online";
import { ROUTE_TIPS } from "@/lib/self-mastery/palaces/starters";
import { anchorBefore } from "@/lib/self-mastery/palaces/photo-stops";
import { AddStopHere, PhotoBar, usePhotoStops, type NewPhotoStop } from "./photo-stop-adder";

export const MAX_PLACES = 200;
const MAX_NAME = 80;

interface Row {
  key: string;
  id?: string;
  name: string;
  /** a photo stop: its photo (signed link, or the scaled photo just added) */
  photo?: string;
  /** added from a photo just now: shown highlighted until renamed */
  fresh?: boolean;
}
export interface EditableRoute {
  id: string;
  name: string;
  places: { id: string; name: string; photo?: string }[];
}

/** Lines of pasted or typed text as place names: one per line, blanks left out. */
export const splitPlaces = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);

/**
 * A route's editor: its name and its places in walking order. Places are added one at a time or pasted as a list (one per line), moved up or
 * down and removed. Nothing is saved until Save. An existing route can also be removed, after a second press.
 * On an existing route (with `userId`), stops can also be added from photos, anywhere in the list: those are saved at once, then renamed like any place.
 */
export function RouteEditor({ route, userId }: { route?: EditableRoute; userId?: string }) {
  const router = useRouter();
  const online = useOnline();
  const ids = useId();
  const counter = useRef(0);
  const nextKey = () => `new-${(counter.current += 1)}`;
  const [name, setName] = useState(route?.name ?? "");
  const [rows, setRows] = useState<Row[]>(() => (route?.places ?? []).map((p) => ({ key: p.id, id: p.id, name: p.name, photo: p.photo })));
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState<"saving" | "removing" | null>(null);
  const [words, setWords] = useState<string | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);

  const room = MAX_PLACES - rows.length;
  const photos = usePhotoStops({ routeId: route?.id ?? "", userId: userId ?? "", room });
  const canPhoto = Boolean(route && userId);
  const addPhotos = async (files: File[], index: number) => {
    const added = await photos.add(files, anchorBefore(rows, index));
    if (!added) return;
    const made = (p: NewPhotoStop): Row => ({ key: p.id, id: p.id, name: p.name, photo: p.photo, fresh: true });
    setRows((r) => [...r.slice(0, index).map((x) => ({ ...x, fresh: false })), ...added.map(made), ...r.slice(index).map((x) => ({ ...x, fresh: false }))]);
  };
  const add = (text: string) => {
    const names = splitPlaces(text).map((n) => n.slice(0, MAX_NAME));
    if (names.length === 0) return;
    setRows((r) => [...r, ...names.slice(0, MAX_PLACES - r.length).map((n) => ({ key: nextKey(), name: n }))]);
    setDraft("");
  };
  const move = (i: number, by: -1 | 1) =>
    setRows((r) => {
      const j = i + by;
      if (j < 0 || j >= r.length) return r;
      const copy = [...r];
      [copy[i], copy[j]] = [copy[j]!, copy[i]!];
      return copy;
    });
  const rename = (i: number, value: string) => setRows((r) => r.map((row, k) => (k === i ? { ...row, name: value.slice(0, MAX_NAME), fresh: false } : row)));
  const drop = (i: number) => setRows((r) => r.filter((_, k) => k !== i));

  const filled = rows.filter((r) => r.name.trim());
  const canSave = online && busy === null && name.trim().length > 0 && filled.length > 0;

  async function save() {
    setBusy("saving");
    setWords(null);
    setProblem(null);
    const out = await runSave(() => saveRoute({ routeId: route?.id, name, places: filled.map((r) => ({ id: r.id, name: r.name })) }));
    setBusy(null);
    if (!out.ok) return setProblem({ failure: out.failure, message: out.message });
    if (!out.value.ok) return setWords(out.value.message);
    router.push("/library/palaces");
    router.refresh();
  }

  async function remove() {
    if (!route) return;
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
  }

  return (
    <div className="flex flex-col gap-6" data-testid="route-editor">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${ids}-name`}>Route name</Label>
        <Input id={`${ids}-name`} value={name} maxLength={MAX_NAME} placeholder="My kitchen" onChange={(e) => setName(e.target.value)} />
      </div>

      <section aria-labelledby={`${ids}-places`} className="flex flex-col gap-3">
        <h2 id={`${ids}-places`} className="text-sm font-medium">
          Places, in walking order <span className="font-normal text-muted-foreground">({rows.length})</span>
        </h2>
        {rows.length === 0 ? <p className="text-sm text-muted-foreground">No places yet. Add the first one below.</p> : null}
        <ol className="flex flex-col gap-2" data-testid="route-places">
          {rows.map((row, i) => (
            <li key={row.key} className="flex flex-col gap-2">
              {canPhoto && i > 0 ? <AddStopHere label={`Add a stop between place ${i} and place ${i + 1}`} disabled={!online || busy !== null || photos.busy !== null || room <= 0} onFiles={(f) => void addPhotos(f, i)} /> : null}
              <div className={`flex items-center gap-2 ${row.fresh ? "rounded-2xl bg-accent p-2 ring-2 ring-primary" : ""}`} data-testid={row.photo ? "photo-stop" : undefined}>
              <span className="w-7 shrink-0 text-right text-sm tabular-nums text-muted-foreground" aria-hidden>
                {i + 1}
              </span>
              {row.photo ? (
                // eslint-disable-next-line @next/next/no-img-element -- the person's own photo (object or signed URL)
                <img src={row.photo} alt="" className="size-14 shrink-0 rounded-xl bg-muted object-cover" />
              ) : null}
              <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                <Input aria-label={`Place ${i + 1}`} value={row.name} maxLength={MAX_NAME} onChange={(e) => rename(i, e.target.value)} />
                {row.fresh ? <span className="px-1 text-xs text-primary">New photo stop · tap to rename</span> : null}
              </div>
              <Button type="button" size="icon-sm" variant="ghost" aria-label={`Move place ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                <ArrowUp />
              </Button>
              <Button type="button" size="icon-sm" variant="ghost" aria-label={`Move place ${i + 1} down`} disabled={i === rows.length - 1} onClick={() => move(i, 1)}>
                <ArrowDown />
              </Button>
              <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove place ${i + 1}`} onClick={() => drop(i)}>
                <Trash2 />
              </Button>
              </div>
            </li>
          ))}
        </ol>
        {canPhoto && rows.length > 0 ? (
          <AddStopHere label="Add a stop after the last place" disabled={!online || busy !== null || photos.busy !== null || room <= 0} onFiles={(f) => void addPhotos(f, rows.length)} />
        ) : null}
        <form
          className="flex items-start gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            add(draft);
          }}
        >
          <textarea
            aria-label="New place"
            rows={1}
            value={draft}
            disabled={room <= 0}
            placeholder={room > 0 ? "Fridge (or paste a list, one place per line)" : `A route holds at most ${MAX_PLACES} places.`}
            className="min-h-8 w-full min-w-0 resize-y rounded-lg border border-input bg-transparent px-2.5 py-1 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm"
            onChange={(e) => (e.target.value.includes("\n") ? add(e.target.value) : setDraft(e.target.value))}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                add(draft);
              }
            }}
          />
          <Button type="submit" variant="outline" disabled={!draft.trim() || room <= 0}>
            <Plus aria-hidden />
            Add
          </Button>
        </form>
      </section>

      {canPhoto ? (
        <PhotoBar onFiles={(f) => void addPhotos(f, rows.length)} disabled={!online || busy !== null || room <= 0} busy={photos.busy} words={photos.words} note={photos.note} />
      ) : null}

      <aside className="rounded-2xl border border-border/40 bg-card p-4 text-sm" aria-label="Tips for a good route">
        <p className="font-medium">A good route</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
          {ROUTE_TIPS.map((tip) => (
            <li key={tip}>{tip}</li>
          ))}
        </ul>
      </aside>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" disabled={!canSave} onClick={save}>
          {busy === "saving" ? "Saving…" : "Save route"}
        </Button>
        {route ? (
          confirmRemove ? (
            <span className="flex flex-wrap items-center gap-2 text-sm">
              Remove this route and its places?
              <Button type="button" variant="destructive" size="sm" disabled={busy !== null || !online} onClick={remove}>
                {busy === "removing" ? "Removing…" : "Yes, remove"}
              </Button>
              <Button type="button" variant="ghost" size="sm" disabled={busy !== null} onClick={() => setConfirmRemove(false)}>
                Keep it
              </Button>
            </span>
          ) : (
            <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => setConfirmRemove(true)}>
              Remove route
            </Button>
          )
        ) : null}
        {!online ? <span className="text-xs text-muted-foreground">You&apos;re offline. Saving waits until you&apos;re back online.</span> : null}
        {words ? (
          <span role="alert" className="text-xs text-destructive">
            {words}
          </span>
        ) : null}
        {problem ? <SaveProblemNotice problem={problem} /> : null}
      </div>
    </div>
  );
}
