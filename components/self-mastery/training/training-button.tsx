"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { useOnline } from "@/lib/client/use-online";
import { RetrievalSessionOverlay } from "../session/retrieval-session-overlay";

const cards = (n: number) => `${n} ${n === 1 ? "card" : "cards"}`;

/** Opens the review screen on the training track only. Closing it reads the page again. */
export function TrainingButton({ ready, answeredToday }: { ready: number; answeredToday: number }) {
  const online = useOnline();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  return (
    <>
      {answeredToday > 0 ? <p className="text-sm text-muted-foreground">{cards(answeredToday)} answered today.</p> : null}
      {ready > 0 ? (
        <Button type="button" className="min-h-11" disabled={!online} onClick={() => setOpen(true)}>
          {answeredToday > 0 ? "Keep going" : "Start"} ({cards(ready)})
        </Button>
      ) : (
        <p className="text-sm" data-testid="training-cards-done">
          {answeredToday > 0 ? "Cards done for today." : "No cards today."}
        </p>
      )}
      {online ? null : <p className="text-sm text-muted-foreground">You are offline. Training needs a connection.</p>}
      <RetrievalSessionOverlay
        training
        open={open}
        onClose={() => {
          setOpen(false);
          router.refresh();
        }}
      />
    </>
  );
}
