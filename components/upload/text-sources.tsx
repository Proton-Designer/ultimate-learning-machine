"use client";

import { useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SignInLink } from "@/components/ui/save-problem";
import { readLink } from "@/app/(app)/library/source-actions";
import { runSave, SLOW_SAVE_TIMEOUT_MS } from "@/lib/client/run-save";
import { LINK_MAX_CHARS, MIN_SOURCE_CHARS, TOO_SHORT_MESSAGE } from "@/lib/self-mastery/sources/rules";
import { markTranscriptTimes } from "@/lib/self-mastery/sources/timestamps";

export interface TextSource {
  from: "paste" | "article" | "captions";
  title: string;
  author: string;
  text: string;
}

const FIELD = "w-full rounded-md border border-input bg-transparent p-3 text-base md:text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50";
export const LINK_NOTE = "ULM's server reads the page once, without signing in anywhere, and keeps its text. For YouTube it tries the public captions, which YouTube often doesn't give.";
export const PASTE_NOTE = "Notes, an article, or a podcast or video transcript. If lines begin with times (like 2:05), a lesson can show the time its quote is said.";

/** "Paste text": a title and the text; nothing leaves the device until "Add to library". */
export function PasteSource({ onText }: { onText: (source: TextSource) => void }) {
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (text.trim().length < MIN_SOURCE_CHARS) return setError(TOO_SHORT_MESSAGE);
        onText({ from: "paste", title: title.trim(), author: "", text: markTranscriptTimes(text) });
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor="paste-title">Title</Label>
        <Input id="paste-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={300} />
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="paste-text">Text</Label>
        <textarea id="paste-text" value={text} onChange={(e) => (setText(e.target.value), setError(null))} rows={7} className={`${FIELD} max-h-64`} />
        <p className="text-xs text-muted-foreground">{PASTE_NOTE}</p>
      </div>
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
      <Button type="submit" size="sm" disabled={!title.trim() || !text.trim()} className="min-h-11 self-start">
        Use this text
      </Button>
    </form>
  );
}

/** "Link": the server reads it on the press; what came back is shown before anything is added. */
export function LinkSource({ onText }: { onText: (source: TextSource) => void }) {
  const [link, setLink] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  const [isPending, startTransition] = useTransition();
  /** A reply that arrives after this panel was left is dropped. */
  const here = useRef<HTMLFormElement>(null);

  return (
    <form
      ref={here}
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!link.trim() || isPending) return;
        setError(null);
        setSignedOut(false);
        startTransition(async () => {
          const result = await runSave(() => readLink(link.trim()), { timeoutMs: SLOW_SAVE_TIMEOUT_MS, failedMessage: "Couldn't read that link just now. Nothing was added." });
          if (!here.current?.isConnected) return;
          if (!result.ok) {
            setError(result.message);
            setSignedOut(result.failure === "signed_out");
            return;
          }
          const read = result.value;
          if (!read.ok) return setError(read.message);
          onText({ from: read.kind, title: read.title, author: read.author ?? "", text: read.text });
        });
      }}
    >
      <div className="flex flex-col gap-1">
        <Label htmlFor="source-link">Article or YouTube link</Label>
        <Input id="source-link" type="text" inputMode="url" autoCapitalize="none" autoCorrect="off" placeholder="https://" value={link} onChange={(e) => (setLink(e.target.value), setError(null))} maxLength={LINK_MAX_CHARS} />
        <p className="text-xs text-muted-foreground">{LINK_NOTE}</p>
      </div>
      {error ? (
        <p role="alert" className="break-words text-xs text-destructive">
          {error}
          {signedOut ? (
            <>
              {" "}
              <SignInLink />
            </>
          ) : null}
        </p>
      ) : null}
      <Button type="submit" size="sm" disabled={!link.trim() || isPending} className="min-h-11 self-start">
        {isPending ? "Getting the text…" : "Get the text"}
      </Button>
    </form>
  );
}

const WHERE = { paste: "Pasted text", article: "Text read from the link", captions: "Captions read from YouTube" } as const;

/** What will be added, said before "Add to library". The beginning is shown; all of it is added. */
export function TextSummary({ source }: { source: TextSource }) {
  const words = source.text.split(/\s+/).filter(Boolean).length;
  const start = Array.from(source.text).slice(0, 400).join("");
  return (
    <div className="flex flex-col gap-1" data-testid="text-summary">
      <p className="text-sm text-foreground">
        {WHERE[source.from]}: {words.toLocaleString("en-US")} words.
      </p>
      <p className="max-h-32 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-border bg-muted/30 p-2 text-xs text-muted-foreground">
        {start}
        {start.length < source.text.length ? "…" : ""}
      </p>
    </div>
  );
}
