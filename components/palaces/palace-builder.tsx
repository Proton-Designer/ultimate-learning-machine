"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SaveProblemNotice } from "@/components/ui/save-problem";
import { buildPalace } from "@/app/(app)/library/palaces/palace-actions";
import { runSave, type SaveProblem } from "@/lib/client/run-save";
import { useOnline } from "@/lib/client/use-online";

const MAX_TITLE = 120;
const MAX_ITEMS = 200;
const TIER_WORDS: Record<string, string> = { core: "Core", useful: "Useful", nice: "Nice to know" };

export interface BuilderRoute {
  id: string;
  name: string;
  placeCount: number;
  kind?: "own" | "body" | "car" | "house" | "video";
  /** For a house route: whether the person passed the house tour. */
  learned?: boolean;
}
/** A house route the person has not learned yet: shown, but not to be picked until they take the tour. */
export const isLocked = (r: BuilderRoute): boolean => r.kind === "house" && !r.learned;
export interface BuilderBook {
  id: string;
  title: string;
  ideas: { title: string; tier: string | null }[];
}

/** The lines of a typed list that become items (blank lines left out). */
export const countItems = (text: string): number => text.split(/\r?\n/).filter((l) => l.trim()).length;

/**
 * The palace builder. The source is a book (its ideas, core first; the person picks how many) or their own list, one item per line. The server reads
 * the book's ideas itself, so only the book and the count are sent. When there are more items than places, the extra ones wait for a place.
 */
export function PalaceBuilder({ routes, books, book }: { routes: BuilderRoute[]; books: { id: string; title: string }[]; book: BuilderBook | null }) {
  const router = useRouter();
  const online = useOnline();
  const ids = useId();
  const [source, setSource] = useState<"book" | "own">(book || books.length > 0 ? "book" : "own");
  const [routeId, setRouteId] = useState(routes.find((r) => !isLocked(r))?.id ?? "");
  const route = routes.find((r) => r.id === routeId && !isLocked(r));
  const locked = routes.some(isLocked);
  const [count, setCount] = useState(() => Math.min(book?.ideas.length ?? 0, route?.placeCount ?? 0) || (book?.ideas.length ?? 0));
  const [list, setList] = useState("");
  const [title, setTitle] = useState(book?.title ?? "");
  const [keep, setKeep] = useState(false);
  const [busy, setBusy] = useState(false);
  const [words, setWords] = useState<string | null>(null);
  const [problem, setProblem] = useState<SaveProblem | null>(null);

  if (routes.length === 0) {
    return (
      <p className="text-sm text-muted-foreground" data-testid="builder-no-routes">
        You need a route with at least one place first.{" "}
        <Link href="/library/palaces" className="underline underline-offset-4">
          Add a starter route or make your own
        </Link>
        .
      </p>
    );
  }

  const itemCount = source === "book" ? (book ? Math.min(count, book.ideas.length) : 0) : countItems(list);
  const places = route?.placeCount ?? 0;
  const tooMany = itemCount > places;
  const canBuild = online && !busy && Boolean(route) && itemCount > 0 && itemCount <= MAX_ITEMS && title.trim().length > 0 && (source === "own" || Boolean(book));

  async function build() {
    setBusy(true);
    setWords(null);
    setProblem(null);
    const out = await runSave(() =>
      buildPalace(source === "book" ? { routeId, title, source, bookId: book!.id, count: itemCount, keep } : { routeId, title, source, list, keep }),
    );
    setBusy(false);
    if (!out.ok) return setProblem({ failure: out.failure, message: out.message });
    if (!out.value.ok) return setWords(out.value.message);
    router.push(`/library/palaces/${out.value.palaceId}`);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-6" data-testid="palace-builder">
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">What to remember</legend>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name={`${ids}-source`} checked={source === "book"} disabled={books.length === 0} onChange={() => setSource("book")} />
          Ideas from a book{books.length === 0 ? <span className="text-muted-foreground"> (no ready books yet)</span> : null}
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="radio" name={`${ids}-source`} checked={source === "own"} onChange={() => setSource("own")} />
          My own list
        </label>
      </fieldset>

      {source === "book" ? (
        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${ids}-book`}>Book</Label>
            <select
              id={`${ids}-book`}
              className="min-h-9 rounded-lg border border-input bg-transparent px-2.5 text-sm"
              value={book?.id ?? ""}
              onChange={(e) => router.replace(e.target.value ? `/library/palaces/new?book=${e.target.value}` : "/library/palaces/new")}
            >
              <option value="">Pick a book…</option>
              {books.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.title}
                </option>
              ))}
            </select>
          </div>
          {book ? (
            book.ideas.length === 0 ? (
              <p className="text-sm text-muted-foreground">This book has no ideas to place yet.</p>
            ) : (
              <>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={`${ids}-count`}>How many ideas (core ideas first)</Label>
                  <Input
                    id={`${ids}-count`}
                    type="number"
                    min={1}
                    max={Math.min(book.ideas.length, MAX_ITEMS)}
                    value={count}
                    className="w-28"
                    onChange={(e) => setCount(Math.max(1, Math.min(Number(e.target.value) || 1, book.ideas.length, MAX_ITEMS)))}
                  />
                </div>
                <ol className="list-decimal space-y-1 pl-6 text-sm" data-testid="builder-ideas">
                  {book.ideas.slice(0, itemCount).map((idea, i) => (
                    <li key={i}>
                      {idea.title}
                      {idea.tier ? <span className="text-xs text-muted-foreground"> · {TIER_WORDS[idea.tier] ?? idea.tier}</span> : null}
                    </li>
                  ))}
                </ol>
              </>
            )
          ) : null}
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <Label htmlFor={`${ids}-list`}>Your list, one item per line</Label>
          <textarea
            id={`${ids}-list`}
            rows={8}
            value={list}
            placeholder={"Milk\nBread: the seeded one\nCall the dentist"}
            className="w-full min-w-0 resize-y rounded-lg border border-input bg-transparent px-2.5 py-1.5 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 md:text-sm"
            onChange={(e) => setList(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">Text after a colon is kept as a note on the item. {itemCount} {itemCount === 1 ? "item" : "items"}.</p>
        </div>
      )}

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${ids}-route`}>Route</Label>
        <select id={`${ids}-route`} className="min-h-9 rounded-lg border border-input bg-transparent px-2.5 text-sm" value={routeId} onChange={(e) => setRouteId(e.target.value)}>
          {route ? null : <option value="">Pick a route…</option>}
          {routes.map((r) => (
            <option key={r.id} value={r.id} disabled={isLocked(r)}>
              {r.name} ({r.placeCount} {r.placeCount === 1 ? "place" : "places"}){isLocked(r) ? " · learn it first" : ""}
            </option>
          ))}
        </select>
        {locked ? (
          <p className="text-xs text-muted-foreground" data-testid="builder-house-locked">
            Learn the ULM House before you build on it.{" "}
            <Link href="/library/palaces/house/tour" className="underline underline-offset-4">
              Take the tour
            </Link>
            .
          </p>
        ) : null}
        {tooMany ? (
          <p className="text-xs text-amber-700 dark:text-amber-400" data-testid="builder-too-many">
            {itemCount} items but only {places} places. The last {itemCount - places} will wait until you give them a place or pick a longer route.
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${ids}-title`}>Palace title</Label>
        <Input id={`${ids}-title`} value={title} maxLength={MAX_TITLE} placeholder="Shopping list" onChange={(e) => setTitle(e.target.value)} />
      </div>

      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
        <span>
          Keep this palace for life
          <span className="block text-xs text-muted-foreground">Save this route for this palace only. Don&apos;t put other lists on it, so the two don&apos;t get mixed up.</span>
        </span>
      </label>

      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" disabled={!canBuild} onClick={build}>
          {busy ? "Building…" : "Build palace"}
        </Button>
        {!online ? <span className="text-xs text-muted-foreground">You&apos;re offline. Building waits until you&apos;re back online.</span> : null}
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
