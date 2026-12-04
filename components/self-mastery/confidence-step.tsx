"use client";

import { Button } from "@/components/ui/button";

/** How sure the person is, said BEFORE the answer shows. The three values are the ones saved with a review (database type confidence_level). */
export type Confidence = "sure" | "think_so" | "guessing";
export const CONFIDENCES = ["sure", "think_so", "guessing"] as const;
export const CONFIDENCE_LABEL: Record<Confidence, string> = { sure: "Sure", think_so: "Think so", guessing: "Guessing" };
/** Where the answer waits for this (the feed's questions and the final test; in Review saying it is optional). */
export const SAY_FIRST = "Say how sure you are to see the answer.";

export function ConfidenceStep({ value, onChange, disabled, buttonClassName }: { value: Confidence | null; onChange: (c: Confidence) => void; disabled?: boolean; buttonClassName?: string }) {
  return (
    <div role="group" aria-label="How sure are you?" className="flex flex-wrap justify-center gap-2">
      {CONFIDENCES.map((c) => (
        <Button key={c} type="button" variant={value === c ? "secondary" : "outline"} size="sm" className={buttonClassName} aria-pressed={value === c} disabled={disabled} onClick={() => onChange(c)}>
          {CONFIDENCE_LABEL[c]}
        </Button>
      ))}
    </div>
  );
}
