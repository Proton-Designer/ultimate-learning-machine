"use client";

import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { SignInLink } from "@/components/ui/save-problem";
import { addTrainingFile } from "@/app/(app)/review/training/actions";
import { runSave, SLOW_SAVE_TIMEOUT_MS } from "@/lib/client/run-save";
import { FILE_TOO_BIG, IMPORT_FAILED, MAX_FILE_BYTES } from "@/lib/self-mastery/training/shape";

const practices = (n: number) => `${n} ${n === 1 ? "practice" : "practices"}`;

/** Adds a training file. Adding one again is safe: practices with the same key are updated and keep their progress. */
export function AddTrainingFile({ first = false }: { first?: boolean }) {
  const id = useId();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ words: string; bad: boolean; signedOut?: boolean } | null>(null);

  async function add(file: File) {
    setMessage(null);
    if (file.size > MAX_FILE_BYTES) return setMessage({ words: FILE_TOO_BIG, bad: true });
    setBusy(true);
    const saved = await runSave(async () => addTrainingFile(await file.text()), { timeoutMs: SLOW_SAVE_TIMEOUT_MS, failedMessage: IMPORT_FAILED });
    setBusy(false);
    if (input.current) input.current.value = ""; // the same file can be chosen again
    if (!saved.ok) return setMessage({ words: saved.message, bad: true, signedOut: saved.failure === "signed_out" });
    if (!saved.value.ok) return setMessage({ words: saved.value.message, bad: true });
    const { practices: n, added } = saved.value;
    setMessage({ words: added === n ? `${practices(n)} added.` : `${practices(n)} read: ${added} new, ${n - added} updated. Your progress is kept.`, bad: false });
    router.refresh();
  }

  return (
    <div className="flex flex-col items-start gap-2 rounded-2xl border border-border/40 bg-card p-4">
      <label htmlFor={id} className="text-sm font-medium">
        {first ? "Add a training file" : "Add or update practices"}
      </label>
      <input
        ref={input}
        id={id}
        type="file"
        accept=".json,application/json"
        disabled={busy}
        className="min-h-11 w-full text-sm file:mr-3 file:min-h-9 file:rounded-lg file:border file:border-border file:bg-background file:px-3 file:text-sm file:font-medium"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void add(file);
        }}
      />
      {busy ? <p className="text-sm text-muted-foreground">Adding...</p> : null}
      {message ? (
        <p className="text-sm" role={message.bad ? "alert" : "status"}>
          {message.words} {message.signedOut ? <SignInLink /> : null}
        </p>
      ) : null}
    </div>
  );
}
