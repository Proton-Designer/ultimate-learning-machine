"use client";

import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { sendQuietly } from "@/lib/client/send-quietly";
import { featureOf } from "@/lib/usage/features";

/** Counts the feature of each page the person arrives at (Settings shows the counts). Shows nothing and never gets in the way. */
export function CountOpens() {
  const path = usePathname();
  const counted = useRef<string | null>(null);
  useEffect(() => {
    if (!path || counted.current === path) return;
    counted.current = path;
    const feature = featureOf(path);
    if (feature) sendQuietly("/api/usage/open", { feature });
  }, [path]);
  return null;
}
