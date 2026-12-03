"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useOnline } from "@/lib/client/use-online";
import { RetrievalSessionOverlay } from "./session/retrieval-session-overlay";

/** Opens the review screen on the weak spots only. Closing it reads the list again. */
export function DrillButton({ count }: { count: number }) {
  const online = useOnline();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" className="min-h-11" disabled={!online} onClick={() => setOpen(true)}>
        Drill these ({count} {count === 1 ? "card" : "cards"})
      </Button>
      {online ? null : <p className="text-sm text-muted-foreground">You are offline. Starting a drill needs a connection.</p>}
      <RetrievalSessionOverlay
        drill
        open={open}
        onClose={() => {
          setOpen(false);
          router.refresh();
        }}
      />
    </>
  );
}
