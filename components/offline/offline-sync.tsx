"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { SignInLink } from "@/components/ui/save-problem";
import { saveOfflineRatings } from "@/app/(app)/settings/offline-actions";
import { runSave, SLOW_SAVE_TIMEOUT_MS } from "@/lib/client/run-save";
import { RATINGS_CHANGED, clearNews, readNews, settle, tidyRatings, toSend, waitingRatings } from "@/lib/offline/ratings";
import { PER_SEND, newsWords, type News } from "@/lib/offline/ratings-rules";

type State = "kept" | "sending" | "offline" | "not_set_up" | "failed" | "signed_out" | "other_person";

/** What is said while ratings wait on this device. */
export function waitingWords(n: number, state: Exclude<State, "other_person">): string {
  const them = `${n} ${n === 1 ? "rating" : "ratings"} from offline practice`;
  const are = n === 1 ? "is" : "are";
  if (state === "sending") return `Saving ${them}…`;
  if (state === "offline") return `${them} ${are} kept on this device and saved when you're online.`;
  if (state === "not_set_up") return `${them} can't be saved on this server yet. ${n === 1 ? "It stays" : "They stay"} on this device.`;
  if (state === "signed_out") return `You were signed out, so ${them} ${are}n't saved. Sign in again to save ${n === 1 ? "it" : "them"}.`;
  if (state === "failed") return `${them} couldn't be saved just now. ${n === 1 ? "It stays" : "They stay"} on this device.`;
  return `${them} ${are} kept on this device, not saved yet.`;
}

/**
 * On every signed-in page: sends the ratings this person gave while practising without internet, when there is a connection, and says what came of them.
 * Only this person's ratings are looked at; the server refuses them for anyone else's session.
 */
export function OfflineSync({ userId }: { userId: string }) {
  const [waiting, setWaiting] = useState(0);
  const [news, setNews] = useState<News>({});
  const [state, setState] = useState<State>("kept");
  const busy = useRef(false);

  const read = useCallback(() => {
    setWaiting(waitingRatings(userId).length);
    setNews(readNews(userId));
  }, [userId]);

  const send = useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    try {
      tidyRatings(userId);
      for (;;) {
        const kept = waitingRatings(userId);
        if (kept.length === 0) return setState("kept");
        if (!navigator.onLine) return setState("offline");
        setState("sending");
        read();
        const batch = kept.slice(0, PER_SEND);
        const out = await runSave(() => saveOfflineRatings(userId, batch.map((r) => toSend(r))), { timeoutMs: SLOW_SAVE_TIMEOUT_MS });
        if (!out.ok) return setState(out.failure === "signed_out" ? "signed_out" : "failed");
        settle(userId, out.value.results);
        if (out.value.stopped) return setState(out.value.stopped);
        // nothing answered and no reason: stop rather than ask for ever
        if (out.value.results.length === 0) return setState("failed");
      }
    } finally {
      busy.current = false;
      read();
    }
  }, [userId, read]);

  useEffect(() => {
    const start = setTimeout(() => {
      read();
      void send();
    }, 0);
    const online = () => void send();
    window.addEventListener("online", online);
    window.addEventListener(RATINGS_CHANGED, read);
    // another tab kept or settled one
    window.addEventListener("storage", read);
    return () => {
      clearTimeout(start);
      window.removeEventListener("online", online);
      window.removeEventListener(RATINGS_CHANGED, read);
      window.removeEventListener("storage", read);
    };
  }, [read, send]);

  const lines = newsWords(news);
  if (state === "other_person" || (waiting === 0 && lines.length === 0)) return null;
  return (
    <div className="flex min-w-0 flex-col items-start gap-1 border-b border-border px-4 py-2 text-sm [overflow-wrap:anywhere] sm:px-6" data-testid="offline-sync">
      <div role="status" className="flex flex-col gap-1">
        {lines.map((line) => (
          <p key={line}>{line}</p>
        ))}
        {waiting > 0 ? (
          <p>
            {waitingWords(waiting, state)}
            {state === "signed_out" ? (
              <>
                {" "}
                <SignInLink />
              </>
            ) : null}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-2">
        {lines.length > 0 ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-11"
            onClick={() => {
              clearNews(userId);
              setNews({});
            }}
          >
            OK
          </Button>
        ) : null}
        {waiting > 0 && (state === "failed" || state === "not_set_up" || state === "offline") ? (
          <Button type="button" variant="outline" size="sm" className="min-h-11" onClick={() => void send()}>
            Try again
          </Button>
        ) : null}
      </div>
    </div>
  );
}
