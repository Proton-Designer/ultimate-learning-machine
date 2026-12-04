"use client";

import { useState } from "react";

export const TOOLS_TITLE = "Tools for this book";

/**
 * The book page's AI tools in one fold, so the lessons come first. `startOpen`: the person just chose an order here, or something in it couldn't be
 * loaded and must be seen. After that it is theirs: a fresh page behind it (a link inside, an answer saved) neither closes nor opens it.
 */
export function BookTools({ about, startOpen, children }: { about: string; startOpen: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(startOpen);
  return (
    <details className="min-w-0 rounded-2xl border border-border/40 bg-card" open={open} onToggle={(e) => setOpen(e.currentTarget.open)} data-testid="book-tools">
      <summary className="min-h-11 cursor-pointer p-4 focus-visible:outline-2">
        <span className="text-sm font-medium text-foreground">{TOOLS_TITLE}</span>
        <span className="block text-xs text-muted-foreground">{about}</span>
      </summary>
      <div className="flex min-w-0 flex-col gap-3 px-3 pb-3">{children}</div>
    </details>
  );
}
