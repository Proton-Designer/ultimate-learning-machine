"use client";

import { ErrorState } from "@/components/shell/error-state";

/** The error screen above the app shell: an error in a layout (for example "the service can't be reached") is not caught by (app)/error.tsx. */
export default function RootError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="mx-auto w-full max-w-xl px-4 py-10">
      <ErrorState error={error} retry={reset} />
    </main>
  );
}
