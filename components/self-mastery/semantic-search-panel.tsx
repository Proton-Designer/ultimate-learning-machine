"use client";

import { useState, useTransition } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { runSave, SLOW_SAVE_TIMEOUT_MS } from "@/lib/client/run-save";
import { searchMyLibrary, type SearchLibraryResult } from "@/app/(app)/library/search-actions";

/**
 * Search box for the library: one query in, one result set back. Three honest result states, none a dead end:
 * `semantic` (ranked by meaning, using the person's own key), `text` (no embeddings-capable key: a real plain
 * substring search over the same content) and `unavailable` (the search itself failed, shown as a message and never
 * swapped for a text result that would look like "no match").
 */
export function SemanticSearchPanel() {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<SearchLibraryResult | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = query.trim();
    if (trimmed.length === 0) {
      setResult(null);
      return;
    }
    startTransition(async () => {
      // Searching only reads (it may call the AI to embed the question: the long limit), so trying again is always safe.
      const outcome = await runSave(() => searchMyLibrary(trimmed), {
        timeoutMs: SLOW_SAVE_TIMEOUT_MS,
        failedMessage: "Search isn't working right now. Try again in a moment.",
        messages: {
          timeout: "Search didn't answer in time. Try again in a moment.",
          unreachable: "ULM can't be reached right now. Try again in a moment.",
          signedOut: "You were signed out. Sign in again to search.",
        },
      });
      setResult(outcome.ok ? outcome.value : { mode: "unavailable", message: outcome.message });
    });
  }

  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-border/40 bg-card p-4">
      <h3 className="text-sm font-medium">Search your library</h3>
      <form onSubmit={handleSubmit} className="flex gap-2">
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search your books…"
          className="flex-1"
          aria-label="Search your library"
        />
        <Button type="submit" size="icon" variant="outline" disabled={isPending} aria-label="Search">
          <Search />
        </Button>
      </form>

      {isPending ? <p className="text-xs text-muted-foreground">Searching…</p> : null}

      {!isPending && result?.mode === "unavailable" ? (
        <p role="status" className="text-xs text-muted-foreground">
          {result.message}
        </p>
      ) : null}

      {!isPending && result && result.mode !== "unavailable" && result.hits.length === 0 && !(result.mode === "semantic" && result.unindexedHits.length > 0) ? (
        <p role="status" className="text-xs text-muted-foreground">
          No matches in your library.
        </p>
      ) : null}

      {!isPending && result && result.mode !== "unavailable" && result.hits.length > 0 ? (
        <div className="flex flex-col gap-2">
          {result.mode === "text" ? (
            <p className="text-xs text-muted-foreground">
              Add an OpenAI or Google key in{" "}
              <Link href="/settings" className="underline">
                Settings
              </Link>{" "}
              for ranked semantic search — showing plain text matches for now.
            </p>
          ) : null}
          <ul className="flex flex-col gap-2">
            {result.hits.map((hit) => (
              <li key={hit.chunkId} className="rounded-lg border border-border p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-xs font-medium text-foreground">{hit.bookTitle}</span>
                  {hit.pageStart !== null ? <span className="shrink-0 text-xs text-muted-foreground">p.{hit.pageStart}</span> : null}
                </div>
                <p className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">{hit.excerpt}</p>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {!isPending && result?.mode === "semantic" && result.unindexedHits.length > 0 ? (
        <div className="flex flex-col gap-2" data-testid="unindexed-hits">
          <p className="text-xs text-muted-foreground">Some of your books aren&apos;t indexed for search by meaning yet, so these are plain text matches.</p>
          <ul className="flex flex-col gap-2">
            {result.unindexedHits.map((hit) => (
              <li key={hit.chunkId} className="rounded-lg border border-border p-3">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-xs font-medium text-foreground">{hit.bookTitle}</span>
                  {hit.pageStart !== null ? <span className="shrink-0 text-xs text-muted-foreground">p.{hit.pageStart}</span> : null}
                </div>
                <p className="mt-1 text-xs text-muted-foreground [overflow-wrap:anywhere]">{hit.excerpt}</p>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
