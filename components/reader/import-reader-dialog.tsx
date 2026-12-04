"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BookOpenText, FileText, Link2, Loader2, Upload } from "lucide-react";
import { runSave, SLOW_SAVE_TIMEOUT_MS } from "@/lib/client/run-save";
import { SignInLink } from "@/components/ui/save-problem";
import { cancelReaderImport, confirmReaderImport, createReaderImport, prepareReaderDoc } from "@/app/(app)/personal/reader-actions";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { createClient } from "@/lib/supabase/client";
import { BOOK_MAX_BYTES, BOOK_MAX_SIZE_MESSAGE } from "@/lib/self-mastery/book-upload-limits";
import { browserStorage, loadSettings } from "@/lib/reader/reader-storage";
import type { ReaderImportPreview } from "@/lib/reader/types";
import { cn } from "@/lib/utils";
import { asNamedType } from "@/lib/self-mastery/bucket-types";

// "books" is hardcoded for the same reason upload-book-dialog.tsx hardcodes it: the actions module is "use server"
// and can only export async functions.
const BOOKS_BUCKET = "books";
const UPLOAD_FAILED = "The upload didn't go through. Check your connection and try again.";
const ACCEPT = ".pdf,.epub,.txt,.text,.md,.markdown,.html,.htm,application/pdf,application/epub+zip,text/plain,text/markdown,text/html";

type Tab = "file" | "paste" | "link";
const TABS: { id: Tab; label: string; icon: typeof FileText }[] = [
  { id: "file", label: "File", icon: Upload },
  { id: "paste", label: "Paste", icon: FileText },
  { id: "link", label: "Link", icon: Link2 },
];

/** Reading-speed estimate shown in the preview ("about 40 min at 300 words per minute"). */
export function readingTimeLabel(words: number, wpm = 300): string {
  const mins = Math.max(1, Math.round(words / wpm));
  if (mins < 60) return `about ${mins} min`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m === 0 ? `about ${h} h` : `about ${h} h ${m} min`;
}

/**
 * Import something to read: a file (PDF, EPUB, text, Markdown, HTML), pasted text, or an article link. Never needs the
 * AI key or the ingestion worker. Shows what was found (title, length, chapters, a sample) before it joins the library.
 */
export function ImportReaderDialog({ trigger, defaultOpen = false }: { trigger?: React.ReactNode; defaultOpen?: boolean }) {
  const router = useRouter();
  const [open, setOpen] = useState(defaultOpen);
  const [tab, setTab] = useState<Tab>("file");
  const [file, setFile] = useState<File | null>(null);
  const [text, setText] = useState("");
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signedOut, setSignedOut] = useState(false);
  /** One random id per attempt, kept for every retry of it: the server makes the book with it, so a retry after "no answer" cannot make a second book. */
  const attemptId = useRef<string | null>(null);
  /** What the attempt was made with (tab, file, text, link). Anything different is a different import: a new attempt, and the old one is taken out. */
  const attemptKey = useRef<string | null>(null);
  /** Set once the file/text/link is stored and the book exists: a same-key retry then only asks to prepare it again (it never makes or uploads it twice). */
  const importUploaded = useRef<string | null>(null);
  /** Set the moment "add to my library" is SENT. From then on nothing here ever deletes that book: the server may have added it even if no answer came back. */
  const confirmSent = useRef<string | null>(null);
  const [bookId, setBookId] = useState<string | null>(null);
  const [preview, setPreview] = useState<ReaderImportPreview | null>(null);
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  const [wpm, setWpm] = useState(300);
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  function reset() {
    attemptId.current = null;
    attemptKey.current = null;
    importUploaded.current = null;
    confirmSent.current = null;
    setSignedOut(false);
    setFile(null);
    setText("");
    setUrl("");
    setError(null);
    setBookId(null);
    setPreview(null);
    setTitle("");
    setAuthor("");
  }

  /** Takes an unfinished import out. Best effort and bounded: giving up on an import must never hang the dialog. True once the server confirmed. */
  async function abandon(id: string | null): Promise<boolean> {
    if (!id) return true;
    // Once "add to my library" was sent for this book, it is the person's book as far as anyone can tell: never take it out, whatever the screen does next.
    if (id === confirmSent.current) return true;
    return (await runSave(() => cancelReaderImport(id), { timeoutMs: 10_000 })).ok;
  }

  function handleOpenChange(next: boolean) {
    if (busy) return; // an in-flight upload can't be abandoned from here
    if (!next) {
      // An attempt that got no answer may still have made a book (its id is the attempt id): take it back out, best effort.
      void abandon(bookId ?? attemptId.current);
      reset();
    }
    setOpen(next);
  }

  function pickFile(picked: File) {
    if (picked.size > BOOK_MAX_BYTES) {
      setError(BOOK_MAX_SIZE_MESSAGE);
      return;
    }
    setFile(picked);
    setError(null);
  }

  // After a failure nothing the person typed or chose is thrown away; the message says so.
  const keptMessage = !error
    ? null
    : preview
      ? "Your title and author are still here."
      : tab === "paste" && text.trim()
        ? "Your text is still here."
        : tab === "link" && url.trim()
          ? "Your link is still here."
          : tab === "file" && file
            ? "Your file is still chosen."
            : null;

  const ready = tab === "file" ? file !== null : tab === "paste" ? text.trim().length > 0 : url.trim().length > 0;

  async function handleImport() {
    setError(null);
    setSignedOut(false);
    setBusy(tab === "link" ? "Fetching the page…" : "Uploading…");
    let id: string | null = null;
    const failWith = (message: string, failure?: string) => {
      setError(message);
      setSignedOut(failure === "signed_out");
    };
    try {
      // A retry is only a retry of the SAME import: if the tab, file, text or link changed since the attempt that got no answer, that attempt is
      // taken out and this one starts from nothing (otherwise the old book would be finished under the old content).
      const key = JSON.stringify([tab, file ? [file.name, file.size, file.lastModified] : null, tab === "paste" ? text : null, tab === "link" ? url.trim() : null]);
      if (attemptId.current && attemptKey.current !== key) {
        const old = attemptId.current;
        attemptId.current = null;
        importUploaded.current = null;
        setBookId(null);
        await abandon(old);
      }
      attemptKey.current = key;
      attemptId.current ??= crypto.randomUUID();
      const attempt = attemptId.current;
      if (importUploaded.current) {
        // The same import again, and the first try already got it stored: it may even be 'ready' by now (preparing finished after the time limit),
        // where making it again would fail every time. Go on with the book that is there, which only needs preparing again.
        id = importUploaded.current;
        setBookId(id);
      } else {
        const created = await runSave(() =>
          createReaderImport(
            tab === "file" && file
              ? { kind: "file", filename: file.name, fileSizeBytes: file.size, attemptId: attempt }
              : tab === "paste"
                ? { kind: "paste", attemptId: attempt }
                : { kind: "url", url: url.trim(), attemptId: attempt },
          ),
          { failedMessage: UPLOAD_FAILED },
        );
        if (!created.ok) {
          // No answer or a failed call: the book may or may not exist. Nothing is removed here; trying again carries the same attempt id and
          // finds it, and closing the dialog takes it back out.
          failWith(created.message, created.failure);
          return;
        }
        if (!created.value.ok) {
          // A refusal is not proof that nothing exists: the server gives up on its database after 20 s and answers "refused" while the book may
          // have been made. The attempt id stays; the same retry finds that book, and closing or changing the form takes it out.
          failWith(created.value.message);
          return;
        }
        id = created.value.bookId;
        setBookId(id);
        if (created.value.upload) {
          const upload = created.value.upload;
          const picked = tab === "file" && file ? file : null;
          const body = asNamedType(picked ?? new Blob([text]), picked?.name ?? "source.txt", upload.contentType);
          // The upload itself is never cut off, however long a big file takes.
          const { error: upErr } = await createClient()
            .storage.from(BOOKS_BUCKET)
            .uploadToSignedUrl(upload.path, upload.token, body, { contentType: upload.contentType });
          if (upErr) throw upErr;
        }
        importUploaded.current = id; // stored and the book exists: a same-key retry only prepares it again
      }
      setBusy("Getting it ready to read…");
      // Building the readable document can take a while (the long limit); preparing again is safe (it rebuilds the same document).
      const prepared = await runSave(() => prepareReaderDoc(id as string), { timeoutMs: SLOW_SAVE_TIMEOUT_MS });
      if (!prepared.ok) {
        failWith(prepared.message, prepared.failure);
        return; // the book stays (it is unconfirmed, so closing or the next import's sweep removes it); retrying reuses it
      }
      if (!prepared.value.ok) {
        // Taken out; the attempt id goes only once the server confirmed that (otherwise a retry finds the same book instead of making another).
        const gone = await abandon(id);
        setBookId(null);
        importUploaded.current = null; // refused for good: the retry goes through create again (same attempt id while the cancel is unconfirmed)
        if (gone) attemptId.current = null;
        setError(prepared.value.message);
        return;
      }
      // The reader keeps the person's speed in this browser; the estimate should match what they will actually see.
      setWpm(loadSettings(browserStorage()).wpm || 300);
      setPreview(prepared.value.preview);
      setTitle(prepared.value.preview.title);
      setAuthor(prepared.value.preview.author ?? "");
    } catch (err) {
      const gone = await abandon(id);
      setBookId(null);
      importUploaded.current = null;
      if (gone) attemptId.current = null;
      const message = err instanceof Error ? err.message : UPLOAD_FAILED;
      setError(/exceeded the maximum allowed size/i.test(message) ? BOOK_MAX_SIZE_MESSAGE : UPLOAD_FAILED);
    } finally {
      setBusy(null);
    }
  }

  async function handleStart() {
    if (!bookId || !title.trim()) return;
    setBusy("Adding to your library…");
    setSignedOut(false);
    // From the moment this is sent, the book is never deleted by this screen (closing, Cancel, a changed form): the server may have added it even if
    // no clear answer comes back, and a deleted book that was in the library is far worse than an unconfirmed one left for the sweep.
    confirmSent.current = bookId;
    // The preview, title and author stay after any failure. Confirming the same book twice is the same row, so a second try is safe.
    const confirmed = await runSave(() => confirmReaderImport(bookId, { title: title.trim(), author: author.trim() || null }), {
      failedMessage: "We couldn't add that to your library. Check your connection and try again.",
    });
    if (!confirmed.ok) {
      setBusy(null);
      setError(confirmed.message);
      setSignedOut(confirmed.failure === "signed_out");
      return;
    }
    const result = confirmed.value;
    if (!result.ok) {
      setBusy(null);
      setError(result.message);
      return;
    }
    attemptId.current = null;
    const id = bookId;
    setBookId(null); // confirmed: closing must not cancel it
    setBusy(null);
    setOpen(false);
    reset();
    router.push(`/read/${id}`);
  }

  async function handleCancelPreview() {
    setBusy("Cancelling…");
    await abandon(bookId);
    setBusy(null);
    reset();
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        {trigger ?? (
          <Button type="button" variant="outline" size="sm" data-testid="import-to-read-trigger" className="gap-1.5">
            <BookOpenText className="size-4" />
            Import to read
          </Button>
        )}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{preview ? "Ready to read" : "Import to read"}</DialogTitle>
        </DialogHeader>

        {preview ? (
          <div className="flex max-h-[65dvh] flex-col gap-4 overflow-y-auto pr-1" data-testid="import-preview">
            <div className="flex flex-col gap-1">
              <Label htmlFor="import-title">Title</Label>
              <Input id="import-title" aria-describedby={error ? "import-error" : undefined} aria-invalid={error ? true : undefined} value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="import-author">Author (optional)</Label>
              <Input id="import-author" aria-describedby={error ? "import-error" : undefined} aria-invalid={error ? true : undefined} value={author} onChange={(e) => setAuthor(e.target.value)} maxLength={200} />
            </div>
            <p className="text-sm text-muted-foreground" data-testid="import-stats">
              {preview.wordCount.toLocaleString("en-US")} words · {readingTimeLabel(preview.wordCount, wpm)} at {wpm} words per minute
              {preview.chapters.length > 1 ? ` · ${preview.chapters.length} chapters` : ""}
            </p>
            {preview.warnings.length > 0 ? (
              <ul className="list-disc pl-5 text-xs text-[var(--accent-warning)]">
                {preview.warnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
            ) : null}
            {preview.chapters.length > 1 ? (
              <ol className="max-h-28 list-decimal overflow-y-auto pl-5 text-xs text-muted-foreground">
                {preview.chapters.slice(0, 40).map((c) => (
                  <li key={`${c.firstWord}-${c.title}`}>{c.title}</li>
                ))}
              </ol>
            ) : null}
            <p className="rounded-lg bg-muted/40 p-3 text-xs leading-relaxed text-muted-foreground">{preview.sample}</p>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <div role="group" aria-label="What to import" className="grid grid-cols-3 gap-1 rounded-lg bg-muted/50 p-1">
              {TABS.map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={tab === id}
                  disabled={busy !== null}
                  onClick={() => {
                    setTab(id);
                    setError(null);
                  }}
                  className={cn("flex min-h-10 items-center justify-center gap-1.5 rounded-md text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring", tab === id ? "bg-background font-medium shadow-sm" : "text-muted-foreground")}
                >
                  <Icon aria-hidden className="size-4" />
                  {label}
                </button>
              ))}
            </div>

            {tab === "file" ? (
              <div
                data-testid="import-dropzone"
                onDragOver={(e) => {
                  if (busy !== null) return;
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  const dropped = e.dataTransfer?.files?.[0];
                  if (busy === null && dropped) pickFile(dropped);
                }}
                className={cn("flex flex-col items-center gap-3 rounded-lg border border-dashed px-4 py-8 text-center", dragging ? "border-ring bg-muted/40" : "border-border")}
              >
                <Upload aria-hidden className="size-6 text-muted-foreground" />
                <p className="text-sm text-muted-foreground" data-testid="import-file-label">
                  {file ? file.name : "Drop a file here, or choose one. PDF, EPUB, text, Markdown or HTML — up to 50 MB."}
                </p>
                <Button type="button" variant="outline" size="sm" onClick={() => fileRef.current?.click()} disabled={busy !== null} aria-describedby={error ? "import-error" : "import-file-label"}>
                  {file ? "Choose a different file" : "Choose file"}
                </Button>
                <input
                  ref={fileRef}
                  type="file"
                  accept={ACCEPT}
                  className="hidden"
                  data-testid="import-file-input"
                  onChange={(e) => {
                    const picked = e.target.files?.[0];
                    if (picked) pickFile(picked);
                  }}
                />
              </div>
            ) : null}

            {tab === "paste" ? (
              <div className="flex flex-col gap-1">
                <Label htmlFor="import-text">Text to read</Label>
                <textarea
                  id="import-text"
                  aria-describedby={error ? "import-error" : undefined} aria-invalid={error ? true : undefined}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  rows={8}
                  disabled={busy !== null}
                  placeholder="Paste an article, chapter or notes…"
                  className="w-full resize-y rounded-lg border border-input bg-transparent px-3 py-2 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
                />
              </div>
            ) : null}

            {tab === "link" ? (
              <div className="flex flex-col gap-1">
                <Label htmlFor="import-url">Article link</Label>
                <Input id="import-url" aria-describedby={error ? "import-error" : undefined} aria-invalid={error ? true : undefined} type="url" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" disabled={busy !== null} />
                <p className="text-xs text-muted-foreground">The page is fetched once and saved as clean text. Pages that need a login can&apos;t be imported — paste the text instead.</p>
              </div>
            ) : null}
          </div>
        )}

        {error ? (
          <p id="import-error" role="alert" className="text-xs text-destructive">
            {error}
            {keptMessage ? ` ${keptMessage}` : ""}
            {signedOut ? (
              <>
                {" "}
                <SignInLink />
              </>
            ) : null}
          </p>
        ) : null}

        <DialogFooter>
          {busy ? (
            <p role="status" className="flex items-center gap-2 text-xs text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden />
              {busy}
            </p>
          ) : null}
          {preview ? (
            <>
              <Button type="button" variant="ghost" disabled={busy !== null} onClick={handleCancelPreview}>
                Cancel
              </Button>
              <Button type="button" disabled={busy !== null || !title.trim()} onClick={handleStart}>
                Start reading
              </Button>
            </>
          ) : (
            <Button type="button" disabled={busy !== null || !ready} onClick={handleImport} className="w-full sm:w-auto">
              {error ? "Try again" : "Import"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
