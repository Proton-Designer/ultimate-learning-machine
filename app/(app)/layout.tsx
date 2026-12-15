import Link from "next/link";
import { redirect } from "next/navigation";
import { getAuthedUser, getProfile } from "@/lib/supabase/auth";
import { LOGIN_PATH } from "@/lib/auth/route-access";
import { AppNav } from "@/components/shell/app-nav";
import { OfflineGuard } from "@/components/offline/offline-guard";
import { OfflineSync } from "@/components/offline/offline-sync";
import { LogoMark } from "@/components/shell/logo";
import { CountOpens } from "@/components/usage/count-opens";
import { GroupActivityPush } from "@/components/groups/group-activity-push";

/** Every page under (app) is private. The proxy already turned signed-out visitors away; this checks again. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getAuthedUser();
  if (!user) redirect(LOGIN_PATH);
  await getProfile(); // makes sure the person has a profile row

  return (
    <div className="min-h-screen pb-[calc(6rem+env(safe-area-inset-bottom))] pt-[env(safe-area-inset-top)] sm:pb-0">
      <OfflineGuard userId={user.id} />
      <CountOpens />
      <GroupActivityPush userId={user.id} />
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm"
      >
        Skip to content
      </a>
      {/* From sm up: logo and the nav in a top bar. On a phone there is no top bar (more room for the page); the floating bottom nav does the job.
          Signing out lives in Settings (the "Me" tab). */}
      <header className="hidden items-center gap-6 border-b border-border px-6 py-3 sm:flex">
        <Link href="/library" aria-label="ULM home" className="flex items-center gap-2 font-semibold">
          <LogoMark className="size-8" />
          ULM
        </Link>
        <AppNav placement="top" />
      </header>
      <OfflineSync userId={user.id} />
      <div id="main" tabIndex={-1} className="outline-none">
        {children}
      </div>
      <AppNav placement="bottom" />
    </div>
  );
}
