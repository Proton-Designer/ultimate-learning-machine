"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, GalleryVertical, Layers, Settings } from "lucide-react";
import { cn } from "@/lib/utils";

export const NAV_ITEMS = [
  { href: "/library", label: "Library", icon: BookOpen },
  { href: "/review", label: "Review", icon: Layers },
  { href: "/feed", label: "Feed", icon: GalleryVertical },
  { href: "/settings", label: "Settings", icon: Settings },
] as const;

/** A path belongs to a nav item when it is that path or sits under it (/library/abc is "Library"). */
export function isActive(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** The app's navigation: a bar under the header from `sm` up, a bar fixed to the bottom on a phone. Both mark the current page. */
export function AppNav({ placement }: { placement: "top" | "bottom" }) {
  const pathname = usePathname() ?? "";
  return (
    <nav
      aria-label={placement === "top" ? "Main" : "Main (mobile)"}
      className={cn(
        placement === "top"
          ? "hidden items-center gap-1 sm:flex"
          : "fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 border-t border-border bg-background/95 pb-[env(safe-area-inset-bottom)] backdrop-blur sm:hidden",
      )}
    >
      {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
        const active = isActive(pathname, href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "flex items-center justify-center gap-2 rounded-md text-sm font-medium transition-colors",
              placement === "top" ? "px-3 py-1.5" : "flex-col gap-0.5 py-2 text-xs",
              active ? "bg-accent text-accent-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Icon className="size-4" aria-hidden />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
