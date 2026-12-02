"use client";

import { useEffect } from "react";

/**
 * The reading surface covers the whole screen. The app frame (skip link, header, bottom bar) is still in the page behind it, so
 * while the reader is open that frame is made inert: nothing in it can take focus and a screen reader skips it. The surface itself
 * is the page's `main` landmark's content. Everything is put back when the reader closes.
 */
export function ReaderChrome({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    const main = document.getElementById("main");
    const frame = main?.parentElement;
    if (!main || !frame) return;
    const hidden = [...frame.children].filter((el) => el !== main && !el.hasAttribute("inert"));
    for (const el of hidden) el.setAttribute("inert", "");
    return () => {
      for (const el of hidden) el.removeAttribute("inert");
    };
  }, []);
  return (
    <div className="fixed inset-0 z-50" data-testid="reader-surface">
      {children}
    </div>
  );
}
