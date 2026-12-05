"use client";

import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { addItems, moveItem, removeItem, removePalace, saveItem, type ChangeResult } from "@/app/(app)/library/palaces/palace-actions";
import { runSave, type SaveProblem } from "@/lib/client/run-save";
import { useOnline } from "@/lib/client/use-online";
import type { Spot } from "@/lib/self-mastery/palaces/store";

const MAX = { item: 200, detail: 1000, image: 600 };

export interface EditorPlace {
  id: string;
  position: number;
  name: string;
  spot: Spot | null;
}

/**
 * One palace, place by place. Each item can be edited (its text, a note and the picture that ties it to its place), moved to another place (the item
 * there swaps over) or taken off. Items without a place wait at the end. The palace can be removed after a second press; its route stays.
 */
export function PalaceEditor({ palaceId, places, unplaced, startEditing }: { palaceId: string; places: EditorPlace[]; unplaced: Spot[]; startEditing?: string }) {
  const router = useRouter();
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<string | null>(startEditing ?? null);
  const [words, setWords] = useState<string | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [adding, setAdding] = useState("");

  /** Shows the outcome of one change. Every call is written as change(runSave(() => action(...))), so each action call sits inside runSave. */
  async function change(saving: ReturnType<typeof runSave<ChangeResult>>, after?: () => void): Promise<boolean> {
    setBusy(true);
    setWords(null);
    setProblem(null);
    const out = await saving;
    setBusy(false);
    if (!out.ok) {
      setProblem({ failure: out.failure, message: out.message });
      return false;
    }
    if (!out.value.ok) {
      setWords(out.value.message);
      return false;
    }
    after?.();
    router.refresh();
    return true;
  }

  const disabled = busy || !online;
  const freePlaces = places.filter((p) => !p.spot).length;
  const moveTargets = (spot: Spot) => places.filter((p) => p.id !== spot.placeId);

  const row = (spot: Spot, where: string) =>
    editing === spot.id ? (
      <SpotForm
        spot={spot}
        disabled={disabled}
        onCancel={() => setEditing(null)}
        onSave={(body) => change(runSave(() => saveItem(palaceId, spot.id, body)), () => setEditing(null))}
      />
    ) : (
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-sm font-medium">{spot.item}</span>
        {spot.detail ? <span className="text-xs text-muted-foreground">{spot.detail}</span> : null}
        {spot.image ? (
          <span className="text-xs italic text-muted-foreground" data-testid="spot-image">
            {spot.image}
            {spot.imageBy === "ai" ? <span className="not-italic"> · AI draft</span> : null}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">No picture yet. Add one: how does {spot.item.length > 40 ? "this item" : `“${spot.item}”`} meet the {where}?</span>
        )}
        <div className="mt-1 flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={() => setEditing(spot.id)}>
            <Pencil aria-hidden />
            Edit
          </Button>
          <select
            aria-label={`Move “${spot.item}” to another place`}
            className="min-h-8 rounded-lg border border-input bg-transparent px-2 text-xs"
            value=""
            disabled={disabled}
            onChange={(e) => {
              const to = e.target.value;
              if (to) void change(runSave(() => moveItem(palaceId, spot.id, to === "none" ? null : to)));
            }}
          >
            <option value="">Move to…</option>
            {moveTargets(spot).map((p) => (
              <option key={p.id} value={p.id}>
                {p.position}. {p.name}
                {p.spot ? ` (swap with “${p.spot.item.slice(0, 30)}”)` : ""}
              </option>
            ))}
            {spot.placeId ? <option value="none">Take it off its place</option> : null}
          </select>
          <Button type="button" size="icon-sm" variant="ghost" aria-label={`Remove “${spot.item}”`} disabled={disabled} onClick={() => change(runSave(() => removeItem(palaceId, spot.id)))}>
            <Trash2 />
          </Button>
        </div>
      </div>
    );

  return (
    <div className="flex flex-col gap-6" data-testid="palace-editor">
      <ol className="flex flex-col gap-2" data-testid="palace-places">
        {places.map((p) => (
          <li key={p.id} id={p.spot ? `spot-${p.spot.id}` : undefined} className="flex scroll-mt-20 gap-3 rounded-2xl border border-border/40 bg-card p-4">
            <span className="w-7 shrink-0 text-right text-sm tabular-nums text-muted-foreground" aria-hidden>
              {p.position}
            </span>
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-xs uppercase tracking-wide text-muted-foreground">{p.name}</span>
              {p.spot ? row(p.spot, p.name.toLowerCase()) : <span className="text-sm text-muted-foreground">Free</span>}
            </div>
          </li>
        ))}
      </ol>

      {unplaced.length > 0 ? (
        <section aria-labelledby="unplaced" className="flex flex-col gap-2" data-testid="palace-unplaced">
          <h2 id="unplaced" className="text-sm font-medium">
            Waiting for a place <span className="font-normal text-muted-foreground">({unplaced.length})</span>
          </h2>
          <p className="text-xs text-muted-foreground">
            {freePlaces > 0 ? "Move each one to a free place." : "Every place is taken. Add places to the route, or swap these with items already placed."}
          </p>
          <ul className="flex flex-col gap-2">
            {unplaced.map((s) => (
              <li key={s.id} className="rounded-2xl border border-dashed border-border p-4">
                {row(s, "place")}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <form
        className="flex flex-col gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (adding.trim()) void change(runSave(() => addItems(palaceId, adding)), () => setAdding(""));
        }}
      >
        <Label htmlFor="palace-add">Add items, one per line</Label>
        <textarea
          id="palace-add"
          rows={2}
          value={adding}
          placeholder="They go on the first free places."
          className="w-full min-w-0 resize-y rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm"
          onChange={(e) => setAdding(e.target.value)}
        />
        <Button type="submit" size="sm" variant="outline" className="w-fit" disabled={disabled || !adding.trim()}>
          Add
        </Button>
      </form>

      <div className="flex flex-wrap items-center gap-3">
        {confirmRemove ? (
          <span className="flex flex-wrap items-center gap-2 text-sm">
            Remove this palace and its items? The route stays.
            <Button type="button" variant="destructive" size="sm" disabled={disabled} onClick={() => change(runSave(() => removePalace(palaceId)), () => router.push("/library/palaces"))}>
              {busy ? "Removing…" : "Yes, remove"}
            </Button>
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setConfirmRemove(false)}>
              Keep it
            </Button>
          </span>
        ) : (
          <Button type="button" variant="ghost" disabled={busy} onClick={() => setConfirmRemove(true)}>
            Remove palace
          </Button>
        )}
        {!online ? <span className="text-xs text-muted-foreground">You&apos;re offline. Changes wait until you&apos;re back online.</span> : null}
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

function SpotForm({
  spot,
  disabled,
  onSave,
  onCancel,
}: {
  spot: Spot;
  disabled: boolean;
  onSave: (body: { item: string; detail: string; image: string }) => Promise<boolean>;
  onCancel: () => void;
}) {
  const ids = useId();
  const [item, setItem] = useState(spot.item);
  const [detail, setDetail] = useState(spot.detail);
  const [image, setImage] = useState(spot.image);
  const area =
    "w-full min-w-0 resize-y rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm";
  return (
    <form
      className="flex flex-col gap-2"
      data-testid="spot-form"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave({ item, detail, image });
      }}
    >
      <Label htmlFor={`${ids}-item`}>Item</Label>
      <Input id={`${ids}-item`} value={item} maxLength={MAX.item} onChange={(e) => setItem(e.target.value)} />
      <Label htmlFor={`${ids}-detail`}>Note</Label>
      <textarea id={`${ids}-detail`} rows={2} className={area} value={detail} maxLength={MAX.detail} onChange={(e) => setDetail(e.target.value)} />
      <Label htmlFor={`${ids}-image`}>Picture: the item at its place</Label>
      <textarea
        id={`${ids}-image`}
        rows={2}
        className={area}
        value={image}
        maxLength={MAX.image}
        placeholder="Big, odd, moving, with a sound or a smell."
        onChange={(e) => setImage(e.target.value)}
      />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={disabled || !item.trim()}>
          Save
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
