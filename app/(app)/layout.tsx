import Link from "next/link";
import { redirect } from "next/navigation";
import { getAuthedUser, getProfile } from "@/lib/supabase/auth";
import { LOGIN_PATH } from "@/lib/auth/route-access";
import { AppNav } from "@/components/shell/app-nav";
import { signOut } from "./actions";

/** Every page under (app) is private. The proxy already turned signed-out visitors away; this checks again. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getAuthedUser();
  if (!user) redirect(LOGIN_PATH);
  await getProfile(); // makes sure the person has a profile row

  return (
    <div className="min-h-screen pb-16 sm:pb-0">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-50 focus:rounded-md focus:bg-background focus:px-3 focus:py-2 focus:text-sm"
      >
        Skip to content
      </a>
      <header className="flex items-center justify-between gap-4 border-b border-border px-4 py-3 sm:px-6">
        <div className="flex items-center gap-6">
          <Link href="/library" className="font-semibold">
            ULM
          </Link>
          <AppNav placement="top" />
        </div>
        <form action={signOut} className="flex items-center gap-3 text-sm">
          {user.email ? <span className="hidden max-w-[16rem] truncate text-muted-foreground sm:inline">{user.email}</span> : null}
          <button type="submit" className="rounded-md px-2 py-1 underline underline-offset-4">
            Sign out
          </button>
        </form>
      </header>
      <div id="main" tabIndex={-1} className="outline-none">
        {children}
      </div>
      <AppNav placement="bottom" />
    </div>
  );
}
