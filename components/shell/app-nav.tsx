"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, GalleryVertical, Layers, Trophy, UserRound } from "lucide-react";
import { cn } from "@/lib/utils";

export const NAV_ITEMS = [
  { href: "/library", label: "Library", icon: BookOpen },
  { href: "/review", label: "Review", icon: Layers },
  { href: "/feed", label: "Feed", icon: GalleryVertical },
  { href: "/library/shared", label: "Friends", icon: Trophy },
  { href: "/settings", label: "Me", icon: UserRound },
] as const;

/** A path belongs to a nav item when it is that path or sits under it (/library/abc is "Library"). */
export function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** The one nav item a path belongs to: the longest href that matches, so /library/shared is "Friends", not also "Library". */
export function activeHref(pathname: string): string | null {
  let best: string | null = null;
  for (const { href } of NAV_ITEMS) if (isActive(pathname, href) && (best === null || href.length > best.length)) best = href;
  return best;
}

/** The app's navigation: a bar in the header from `sm` up, a floating pill fixed to the bottom on a phone. Both mark the current page. */
export function AppNav({ placement }: { placement: "top" | "bottom" }) {
  const current = activeHref(usePathname() ?? "");
  return (
    <nav
      aria-label={placement === "top" ? "Main" : "Main (mobile)"}
      className={cn(
        placement === "top"
          ? "hidden items-center gap-1 sm:flex"
          : "fixed inset-x-3 bottom-[calc(0.75rem+env(safe-area-inset-bottom))] z-40 grid grid-cols-5 rounded-full border border-border bg-card/95 px-1 py-1 shadow-lg shadow-black/40 backdrop-blur sm:hidden",
      )}
    >
      {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
        const active = href === current;
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex items-center justify-center gap-2 text-sm font-medium transition-colors",
              placement === "top" ? "rounded-full px-3 py-1.5" : "min-h-14 flex-col gap-0.5 rounded-full text-[11px]",
              active ? (placement === "top" ? "bg-accent text-accent-foreground" : "text-primary") : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon className={placement === "top" ? "size-4" : "size-[22px]"} aria-hidden />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
