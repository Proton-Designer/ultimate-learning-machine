import { cn } from "@/lib/utils";

/** The ULM mark: an open book, and above it the dot of the idea you keep. Same drawing as app/icon.svg (the tab and home-screen icon). */
export function LogoMark({ className, title }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={cn("size-9 shrink-0", className)} role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true}>
      <rect width="64" height="64" rx="16" fill="#123a28" />
      <path d="M14 22c6-3 12-3 18 1v24c-6-4-12-4-18-1z" fill="none" stroke="#4ade80" strokeWidth="4" strokeLinejoin="round" />
      <path d="M50 22c-6-3-12-3-18 1v24c6-4 12-4 18-1z" fill="none" stroke="#4ade80" strokeWidth="4" strokeLinejoin="round" />
      <circle cx="32" cy="14" r="4" fill="#bbf7d0" />
    </svg>
  );
}
