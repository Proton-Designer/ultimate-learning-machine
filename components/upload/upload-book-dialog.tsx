"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Plus, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { prepareBookUpload, finalizeBookUpload, cancelBookUpload, getBookProcessingRoute } from "@/app/(app)/personal/self-mastery-actions";
import { createClient } from "@/lib/supabase/client";
import { BOOK_MAX_BYTES, BOOK_MAX_SIZE_MESSAGE } from "@/lib/self-mastery/book-upload-limits";
import { estimateAgentSteps, agentEstimateMessage } from "@/lib/self-mastery/agent-estimate";
import { lessonSourceKind } from "@/lib/self-mastery/ingestion/documents";
import { EMPTY_FILE_MESSAGE, UNSUPPORTED_BOOK_TYPE_MESSAGE, UPLOAD_CUT_OFF_MESSAGE } from "@/lib/self-mastery/upload-sources";
import { friendlyUploadError } from "@/lib/self-mastery/upload-errors";

// The bucket name, written out here: the actions file is a "use server" module and can only export async functions.
const BOOKS_BUCKET = "books";

/**
 * "Add a book". The person picks a file and a title; everything else is decided on the server (the storage path, the size and
 * type that count, whether processing is running). Three hops: prepare (server action) -> the browser uploads straight to
 * Storage with the signed address the server minted -> finalize (server action, which re-reads what Storage really holds).
 * Any failure after prepare calls cancelBookUpload so no half-done book or file is left behind.
 * Export it and place it on the library page; the screen decides where the button goes.
 */
export function UploadBookDialog({ trigger }: { trigger?: React.ReactNode }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [author, setAuthor] = useState("");
  /** "standard" (one AI call per section) or "batch" (several sections per call: lower cost, slower first cards). */
  const [ingestionMode, setIngestionMode] = useState<"standard" | "batch">("standard");
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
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
    setFile(null);
    setTitle("");
    setAuthor("");
    setIngestionMode("standard");
    setError(null);
    setRoute(null);
  }

  function handleOpenChange(next: boolean) {
    if (isPending) return; // an upload in flight cannot be abandoned half way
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

  function handleSubmit() {
    if (!file) {
      setError("Choose a file to get started.");
      return;
    }
    setError(null);
    startTransition(async () => {
      let prepared;
      try {
        prepared = await prepareBookUpload(title.trim(), author.trim(), ingestionMode, file.size, file.name);
      } catch {
        setError(UPLOAD_CUT_OFF_MESSAGE);
        return;
      }
      if (!prepared.ok) {
        setError(prepared.message);
        return;
      }
      const { bookId, path, token, contentType } = prepared;
      try {
        const supabase = createClient();
        const { error: uploadError } = await supabase.storage.from(BOOKS_BUCKET).uploadToSignedUrl(path, token, file, { contentType });
        if (uploadError) throw uploadError;

        const result = await finalizeBookUpload(bookId, path);
        if (!result.ok) {
          await cancelBookUpload(bookId).catch(() => {});
          setError(result.message);
          return;
        }
        handleOpenChange(false);
        router.push(`/library/${result.bookId}`);
      } catch (err) {
        await cancelBookUpload(bookId).catch(() => {});
        setError(friendlyUploadError(err));
      }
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
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a book</DialogTitle>
          <DialogDescription>Choose a PDF, EPUB, TXT or Markdown file up to 50 MB. It is turned into lessons and cards for you to study.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-col gap-4">
          {!file ? (
            <div className="flex flex-col items-center gap-3 rounded-lg border border-dashed border-border px-4 py-8 text-center">
              <Upload className="size-6 text-muted-foreground" aria-hidden="true" />
              <p className="text-sm text-muted-foreground">Choose a PDF, EPUB, TXT or Markdown file to get started.</p>
              <Button type="button" variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
                Choose file
              </Button>
              <p className="text-xs text-muted-foreground">Works best with non-fiction. A scanned PDF (pictures of pages, no text) can&apos;t be read.</p>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <p className="break-all text-sm text-foreground">{file.name}</p>
              <div className="flex flex-col gap-1">
                <Label htmlFor="book-title">Title</Label>
                <Input id="book-title" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus maxLength={300} />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="book-author">Author (optional)</Label>
                <Input id="book-author" value={author} onChange={(e) => setAuthor(e.target.value)} maxLength={300} />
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
                <p data-testid="agent-estimate" className="rounded-md border border-border/40 bg-muted/30 p-2 text-xs text-muted-foreground">
                  You have no AI key, so your connected agent will process this book. {agentEstimateMessage(estimateAgentSteps({ bytes: file.size, filename: file.name }))} The exact number is shown on the book page once it has
                  been read.
                </p>
              ) : null}
              {route === "none" ? (
                <p data-testid="no-ai-warning" className="rounded-md border border-border/40 bg-muted/30 p-2 text-xs text-muted-foreground">
                  The book will upload, but it can&apos;t be turned into lessons until you add an AI key in Settings or connect an agent. You can add a key later and tap Try again.
                </p>
              ) : null}
            </div>
          )}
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
      </DialogContent>
    </Dialog>
  );
}
