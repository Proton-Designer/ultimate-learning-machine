"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { prepareBookUpload, finalizeBookUpload, cancelBookUpload, getBookProcessingRoute } from "@/app/(app)/personal/self-mastery-actions";
import { createClient } from "@/lib/supabase/client";
import { runSave, SLOW_SAVE_TIMEOUT_MS } from "@/lib/client/run-save";
import { SignInLink } from "@/components/ui/save-problem";
import { BOOK_MAX_BYTES, BOOK_MAX_SIZE_MESSAGE } from "@/lib/self-mastery/book-upload-limits";
import { estimateAgentSteps, agentEstimateMessage } from "@/lib/self-mastery/agent-estimate";
import { lessonSourceKind } from "@/lib/self-mastery/ingestion/documents";
import { EMPTY_FILE_MESSAGE, UNSUPPORTED_BOOK_TYPE_MESSAGE, UPLOAD_CUT_OFF_MESSAGE, UPLOAD_NOT_FOUND_MESSAGE } from "@/lib/self-mastery/upload-sources";
import { friendlyUploadError } from "@/lib/self-mastery/upload-errors";
import type { TextOrigin } from "@/lib/self-mastery/sources/origin";
import { textFileName } from "@/lib/self-mastery/sources/rules";
import { LinkSource, PasteSource, PodcastSource, TextSummary, type TextSource } from "./text-sources";
import { SayIt } from "@/components/shared/say-it";
import { NOTES_MAX_CHARS } from "@/lib/self-mastery/learning-notes/lines";
import { asNamedType } from "@/lib/self-mastery/bucket-types";

// The bucket name, written out here: the actions file is a "use server" module and can only export async functions.
const BOOKS_BUCKET = "books";
const KINDS = [
  ["file", "File"],
  ["paste", "Paste text"],
  ["link", "Link"],
  ["podcast", "Podcast"],
] as const;

/**
 * "Add a book". The person picks a file (or pastes text, or gives a link whose text then becomes a .txt file) and a title; everything else is decided on the server (the storage path, the size and
 * type that count, whether processing is running). Three hops: prepare (server action) -> the browser uploads straight to
 * Storage with the signed address the server minted -> finalize (server action, which re-reads what Storage really holds).
 * Any failure after prepare calls cancelBookUpload so no half-done book or file is left behind.
 * Export it and place it on the library page; the screen decides where the button goes.
 */
export function UploadBookDialog({ trigger }: { trigger?: React.ReactNode }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [kind, setKind] = useState<(typeof KINDS)[number][0]>("file");
  /** Set when the file was made here from pasted or linked text. */
  const [textSource, setTextSource] = useState<TextSource | null>(null);
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  /** "What do you want to learn?" (optional): every point ends up in a lesson of the book. */
  const [learn, setLearn] = useState("");
  /** "standard" (one AI call per section) or "batch" (several sections per call: lower cost, slower first cards). */
  const [ingestionMode, setIngestionMode] = useState<"standard" | "batch">("standard");
  const [error, setError] = useState<string | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  /** The book is added and its page is on the way: the window stays and says so, so that the library behind it is never taken for the answer. */
  const [opening, setOpening] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  /**
   * One random id per attempt, kept for every retry of it: the server makes the book with this id, so a retry after "no answer" finds the
   * first try's book instead of making a second one (see prepareBookUpload). It is also the book's id, which lets closing the dialog clean up.
   */
  const attemptId = useRef<string | null>(null);
  /** Set once the file is in Storage: a retry then only asks the server to finish (finalize is safe to repeat), it does not upload again. */
  const uploaded = useRef<{ bookId: string; path: string } | null>(null);
  /** What the attempt was made with (file, title, author, mode). Anything different is a different book: a new attempt, and the old one is taken out. */
  const attemptKey = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  /** How this book would be processed (own key / a connected agent / neither yet). Asked once a file is picked; a failure shows nothing extra. */
  const [route, setRoute] = useState<"inline" | "queue" | "none" | null>(null);

  useEffect(() => {
    if (!file) return;
    let cancelled = false;
    Promise.resolve()
      .then(() => getBookProcessingRoute())
      .then((r) => {
        if (!cancelled) setRoute(r);
      })
      .catch(() => {
        if (!cancelled) setRoute(null);
      });
    return () => {
      cancelled = true;
    };
  }, [file]);

  function reset() {
    attemptId.current = null;
    uploaded.current = null;
    attemptKey.current = null;
    setSignedOut(false);
    setFile(null);
    setKind("file");
    setTextSource(null);
    setTitle("");
    setAuthor("");
    setLearn("");
    setIngestionMode("standard");
    setError(null);
    setRoute(null);
    setOpening(null);
  }

  function handleOpenChange(next: boolean) {
    if (isPending) return; // an upload in flight cannot be abandoned half way
    // A book from an attempt that never finished (it got no answer, then the person gave up) is taken back out. This only ever touches
    // a book of this person that is still 'uploading'; one that moved on is left alone.
    if (!next && attemptId.current) {
      const unfinished = attemptId.current;
      void runSave(() => cancelBookUpload(unfinished), { timeoutMs: 10_000 });
    }
    setOpen(next);
    if (!next) reset();
  }

  function handlePickFile(picked: File) {
    // Checked here first so a file that is going to fail never reaches the title form. The server checks again, and checks what
    // Storage really holds.
    if (!lessonSourceKind(picked.name)) {
      setError(UNSUPPORTED_BOOK_TYPE_MESSAGE);
      return;
    }
    if (picked.size === 0) {
      setError(EMPTY_FILE_MESSAGE);
      return;
    }
    if (picked.size > BOOK_MAX_BYTES) {
      setError(BOOK_MAX_SIZE_MESSAGE);
      return;
    }
    setFile(picked);
    setError(null);
    if (!title.trim()) setTitle(picked.name.replace(/\.(pdf|epub|txt|md|markdown)$/i, ""));
  }

  /** Pasted or linked text goes the same way as a picked .txt file from here on. */
  function handleText(source: TextSource) {
    const made = new File([source.text], textFileName(source.title), { type: "text/plain" });
    if (made.size > BOOK_MAX_BYTES) return setError(BOOK_MAX_SIZE_MESSAGE);
    setFile(made);
    setTextSource(source);
    setTitle(source.title);
    setAuthor(source.author);
    setError(null);
  }

  function handleSubmit() {
    if (!file) {
      setError("Choose a file to get started.");
      return;
    }
    setError(null);
    setSignedOut(false);
    startTransition(async () => {
      const fail = (message: string, failure?: string) => {
        setError(message);
        setSignedOut(failure === "signed_out");
      };
      // The title, author and file stay in the form after any failure, so trying again is one tap. But a retry is only a retry of the SAME book:
      // if the file, title, author or mode changed since the attempt that got no answer, that attempt is taken out (best effort, only while it is
      // still an unfinished upload) and this one starts from nothing. Otherwise the old file would be finished under the old words.
      const key = JSON.stringify([file.name, file.size, file.lastModified, title.trim(), author.trim(), ingestionMode, learn.trim()]);
      if (attemptId.current && attemptKey.current !== key) {
        const old = attemptId.current;
        attemptId.current = null;
        uploaded.current = null;
        await runSave(() => cancelBookUpload(old), { timeoutMs: 10_000 });
      }
      attemptKey.current = key;
      let bookId: string;
      let path: string;
      if (uploaded.current) {
        ({ bookId, path } = uploaded.current);
      } else {
        attemptId.current ??= crypto.randomUUID();
        // a text made here says where it came from; a picked file has nothing to add
        const from = textSource ? { from: textSource.from, link: textSource.link } : undefined;
        const origin: [origin?: TextOrigin, learn?: string] = learn.trim() ? [from, learn.trim()] : from ? [from] : [];
        const prepared = await runSave(() => prepareBookUpload(title.trim(), author.trim(), ingestionMode, file.size, file.name, attemptId.current ?? undefined, ...origin), {
          failedMessage: UPLOAD_CUT_OFF_MESSAGE,
        });
        if (!prepared.ok) return fail(prepared.message, prepared.failure);
        if (!prepared.value.ok) {
          // A refusal is not proof that nothing exists: the server gives up on its database after 20 s and answers "refused" while the book may
          // have been made. The attempt id stays, so the same retry finds that book; closing or changing the form takes it back out.
          return fail(prepared.value.message);
        }
        ({ bookId, path } = prepared.value);
        const { token, contentType } = prepared.value;
        try {
          const supabase = createClient();
          const { error: uploadError } = await supabase.storage.from(BOOKS_BUCKET).uploadToSignedUrl(path, token, asNamedType(file, file.name, contentType), { contentType });
          if (uploadError) throw uploadError;
        } catch (err) {
          // The upload failed: take the unfinished book out; the attempt id is dropped only once that is confirmed (otherwise closing retries it).
          const cancelled = await runSave(() => cancelBookUpload(bookId), { timeoutMs: 10_000 });
          if (cancelled.ok) attemptId.current = null;
          return fail(friendlyUploadError(err));
        }
        uploaded.current = { bookId, path };
      }

      // Finishing re-reads what Storage holds and queues the book. The long limit; never cut off the upload itself (that step above has no limit at all).
      const result = await runSave(() => finalizeBookUpload(bookId, path), { timeoutMs: SLOW_SAVE_TIMEOUT_MS, failedMessage: UPLOAD_CUT_OFF_MESSAGE });
      if (!result.ok) {
        // No answer: the book may or may not be queued, so nothing is removed here. Trying again only finishes it (safe to repeat).
        return fail(result.message, result.failure);
      }
      if (!result.value.ok) {
        // Refused, but the book and its file may still be there (the server never deletes after an unclear answer): nothing is removed and
        // nothing is dropped. The retry only finishes (finalizing twice is safe); closing the dialog or changing the form takes it out.
        // One exception: "we couldn't find your upload" means the file is not in Storage, so the retry puts it there again (same attempt, same book).
        if (result.value.message === UPLOAD_NOT_FOUND_MESSAGE) uploaded.current = null;
        // The other exception: the server removed the book and its file for sure (empty, too big, wrong type, damaged). There is nothing left to
        // finish, so the next try starts a new attempt (a new book), and the message stays on screen. Closing then has nothing to take back out.
        if (result.value.removed) {
          attemptId.current = null;
          uploaded.current = null;
        }
        return fail(result.value.message);
      }
      attemptId.current = null; // done: closing must not cancel it
      uploaded.current = null;
      setOpening(result.value.bookId);
      router.push(`/library/${result.value.bookId}`);
    });
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        {trigger ?? (
          <Button type="button" variant="outline" size="sm" data-testid="add-book-trigger" className="gap-1.5">
            <Plus className="size-4" aria-hidden="true" />
            Add a book
          </Button>
        )}
      </DialogTrigger>
      {/* it scrolls: with pasted text it can be taller than a small phone */}
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Add a book</DialogTitle>
          <DialogDescription>Add a PDF, EPUB, TXT or Markdown file up to 50 MB, pasted text, a link, or a podcast episode that has a transcript. It is turned into lessons and cards for you to study.</DialogDescription>
        </DialogHeader>
        {opening ? (
          <div className="flex flex-col items-start gap-2">
            <p role="status" className="text-sm">
              Your book is added. Opening its page…
            </p>
            <Link href={`/library/${opening}`} className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">
              Open it now
            </Link>
          </div>
        ) : (
          <>
          <div className="flex flex-col gap-4">
            {!file ? (
              <div className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap" role="group" aria-label="What to add">
                {KINDS.map(([id, label]) => (
                  <Button key={id} type="button" size="sm" aria-pressed={kind === id} variant={kind === id ? "default" : "outline"} onClick={() => (setKind(id), setError(null))} className="min-h-11 flex-1">
                    {label}
                  </Button>
                ))}
              </div>
            ) : null}
            {!file && kind === "paste" ? <PasteSource onText={handleText} /> : null}
            {!file && kind === "link" ? <LinkSource onText={handleText} /> : null}
            {!file && kind === "podcast" ? <PodcastSource onText={handleText} /> : null}
            {!file && kind === "file" ? (
              <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border px-4 py-8 text-center">
                <Upload className="size-6 text-muted-foreground" aria-hidden="true" />
                <p className="text-sm text-muted-foreground">Choose a PDF, EPUB, TXT or Markdown file to get started.</p>
                <Button type="button" variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
                  Choose file
                </Button>
                <p className="text-xs text-muted-foreground">Works best with non-fiction. A scanned PDF (pictures of pages, no text) can&apos;t be read.</p>
              </div>
            ) : null}
            {file ? (
              <div className="flex flex-col gap-3">
                {textSource ? <TextSummary source={textSource} /> : <p className="break-all text-sm text-foreground">{file.name}</p>}
                <div className="flex flex-col gap-1">
                  <Label htmlFor="book-title">Title</Label>
                  <Input id="book-title" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus maxLength={300} />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="book-author">Author (optional)</Label>
                  <Input id="book-author" value={author} onChange={(e) => setAuthor(e.target.value)} maxLength={300} />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="book-learn">What do you want to learn? (optional)</Label>
                  <textarea
                    id="book-learn"
                    value={learn}
                    onChange={(e) => setLearn(e.target.value)}
                    maxLength={NOTES_MAX_CHARS}
                    rows={4}
                    disabled={isPending}
                    placeholder="Your notes or takeaways, one per line"
                    aria-describedby="book-learn-about"
                    className="max-h-64 w-full rounded-md border border-input bg-transparent p-3 text-base md:text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  />
                  <p id="book-learn-about" className="text-xs text-muted-foreground">
                    Each point becomes a lesson, or joins one that covers it. The book still gets its other lessons too.
                  </p>
                  <SayIt value={learn} onChange={setLearn} stop={isPending} max={NOTES_MAX_CHARS} testId="learn-say-it" />
                </div>
                <div className="flex flex-col gap-1.5">
                  <Label>Processing mode</Label>
                  <div className="flex gap-1.5">
                    <Button type="button" size="sm" aria-pressed={ingestionMode === "standard"} variant={ingestionMode === "standard" ? "default" : "outline"} onClick={() => setIngestionMode("standard")}>
                      Standard
                    </Button>
                    <Button type="button" size="sm" aria-pressed={ingestionMode === "batch"} variant={ingestionMode === "batch" ? "default" : "outline"} onClick={() => setIngestionMode("batch")}>
                      Batch (lower cost)
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">Batch combines several sections per AI call to cost less. It can take longer to see your first cards.</p>
                </div>
                {route === "queue" ? (
                  <p data-testid="agent-estimate" className="rounded-md border border-border bg-muted/30 p-2 text-xs text-muted-foreground">
                    You have no AI key, so your connected agent will process this book. {agentEstimateMessage(estimateAgentSteps({ bytes: file.size, filename: file.name }))} The exact number is shown on the book page once it has
                    been read.
                  </p>
                ) : null}
                {route === "none" ? (
                  <p data-testid="no-ai-warning" className="rounded-md border border-border bg-muted/30 p-2 text-xs text-muted-foreground">
                    The book will upload, but it can&apos;t be turned into lessons until you add an AI key in Settings or connect an agent. You can add a key later and tap Try again.
                  </p>
                ) : null}
              </div>
            ) : null}
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.epub,.txt,.md,.markdown"
              className="hidden"
              aria-label="Choose a book file"
              onChange={(e) => {
                const picked = e.target.files?.[0];
                if (picked) handlePickFile(picked);
                e.target.value = ""; // so picking the same file again after a refusal fires again
              }}
            />
            {error ? (
              <p role="alert" className="text-xs text-destructive">
                {error}
                {signedOut ? (
                  <>
                    {" "}
                    <SignInLink />
                  </>
                ) : null}
              </p>
            ) : null}
          </div>
          {file ? (
            <DialogFooter>
              {isPending ? (
                <p role="status" className="text-xs text-muted-foreground">
                  Uploading…
                </p>
              ) : null}
              <Button type="button" disabled={!title.trim() || isPending} onClick={handleSubmit} className="w-full sm:w-auto">
                {isPending ? "Uploading…" : "Add to library"}
              </Button>
            </DialogFooter>
          ) : null}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
