"use client";

import { useEffect } from "react";
import { keepOnlyOwn, removePack } from "@/lib/offline/browser";

/** On every signed-in page: what another person kept in this browser goes. On the sign-in pages (no `userId`): everything kept goes. */
export function OfflineGuard({ userId }: { userId: string | null }) {
  useEffect(() => {
    if (userId) void keepOnlyOwn(userId);
    else void removePack();
  }, [userId]);
  return null;
}
