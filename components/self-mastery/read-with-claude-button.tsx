"use client";

import { useState } from "react";
import { MessageCircleQuestion } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CLAUDE_NEW_CHAT_URL, readingPartnerPrompt } from "@/lib/self-mastery/reading-partner-prompt";

type Copy = "copying" | "copied" | "failed";

/**
 * Copies a reading-partner prompt for this book and says what to do with it in Claude. The app sends nothing to any AI and uses no key.
 * Opening Claude is its own press: a new tab opened after waiting for the copy is blocked on some phones, and would hide the steps.
 */
export function ReadWithClaudeButton({ title, author }: { title: string; author: string | null }) {
  const [open, setOpen] = useState(false);
  const [copy, setCopy] = useState<Copy>("copying");
  const prompt = readingPartnerPrompt({ title, author });

  async function copyPrompt() {
    setCopy("copying");
    try {
      // missing altogether on a page without https: that throws here too, and the prompt is shown to copy by hand
      await navigator.clipboard.writeText(prompt);
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        className="gap-1.5"
        data-testid="read-with-claude"
        onClick={() => {
          setOpen(true);
          void copyPrompt();
        }}
      >
        <MessageCircleQuestion aria-hidden className="size-4" />
        Read with Claude
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Read with Claude</DialogTitle>
            <DialogDescription>Ask questions out loud while you read. This uses your own Claude account.</DialogDescription>
          </DialogHeader>
          <p role="status" className="text-sm font-medium text-foreground">
            {copy === "copied" ? "Prompt copied." : copy === "failed" ? "The prompt couldn't be copied. Select it below and copy it." : "Copying the prompt…"}
          </p>
          {copy === "failed" ? (
            <textarea
              readOnly
              aria-label="Prompt to copy"
              value={prompt}
              rows={6}
              onFocus={(e) => e.currentTarget.select()}
              className="w-full rounded-xl border border-border bg-background p-3 text-base text-foreground focus-visible:outline-2 sm:text-sm"
            />
          ) : null}
          <ol className="list-decimal space-y-1.5 pl-5 text-sm text-muted-foreground">
            <li>Open Claude and paste the prompt.</li>
            <li>Attach your copy of the book, then send.</li>
            <li>Switch to voice and start reading. If voice can&apos;t find a passage, read it out loud.</li>
          </ol>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => void copyPrompt()} disabled={copy === "copying"}>
              Copy again
            </Button>
            <Button asChild>
              <a href={CLAUDE_NEW_CHAT_URL} target="_blank" rel="noopener noreferrer">
                Open Claude
              </a>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
