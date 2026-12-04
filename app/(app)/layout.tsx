import Link from "next/link";
import { redirect } from "next/navigation";
import { getAuthedUser, getProfile } from "@/lib/supabase/auth";
import { LOGIN_PATH } from "@/lib/auth/route-access";
import { AppNav } from "@/components/shell/app-nav";
import { OfflineGuard } from "@/components/offline/offline-guard";
import { OfflineSync } from "@/components/offline/offline-sync";
import { SignOutForm } from "@/components/shell/sign-out-form";
import { CountOpens } from "@/components/usage/count-opens";

/** Every page under (app) is private. The proxy already turned signed-out visitors away; this checks again. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getAuthedUser();
  if (!user) redirect(LOGIN_PATH);
  await getProfile(); // makes sure the person has a profile row

  return (
    <div className="min-h-screen pb-16 sm:pb-0">
      <OfflineGuard userId={user.id} />
      <CountOpens />
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm"
      >
        Skip to content
      </a>
      <header className="flex items-center justify-between gap-4 border-b border-border px-4 py-3 sm:px-6">
        <div className="flex items-center gap-6">
          <Link href="/library" className="font-semibold max-sm:inline-flex max-sm:min-h-11 max-sm:min-w-11 max-sm:items-center max-sm:justify-center">
            ULM
          </Link>
          <AppNav placement="top" />
        </div>
        <SignOutForm email={user.email} userId={user.id} />
      </header>
      <OfflineSync userId={user.id} />
      <div id="main" tabIndex={-1} className="outline-none">
        {children}
      </div>
      <AppNav placement="bottom" />
    </div>
  );
}
