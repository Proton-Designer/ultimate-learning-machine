"use client";

import { useEffect } from "react";
import { keepOnlyOwn, removePack } from "@/lib/offline/browser";
import { tidyRatings } from "@/lib/offline/ratings";

/**
 * On every signed-in page: the download another person kept in this browser goes. On the sign-in pages (no `userId`): the download goes. Ratings waiting
 * to be saved stay there (a session that ran out must not lose them); they are never shown or sent for anyone but their owner, and the Sign out button
 * removes them, after saying so.
 */
export function OfflineGuard({ userId }: { userId: string | null }) {
  useEffect(() => {
    if (userId) {
      tidyRatings(userId);
      void keepOnlyOwn(userId);
    } else void removePack();
  }, [userId]);
  return null;
}
