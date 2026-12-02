"use client";

import { ErrorState } from "@/components/shell/error-state";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto w-full max-w-xl px-4 py-10">
      <ErrorState error={error} retry={reset} />
    </div>
  );
}
