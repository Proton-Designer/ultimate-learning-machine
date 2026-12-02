import { redirect } from "next/navigation";
import { getAuthedUser, getProfile } from "@/lib/supabase/auth";
import { LOGIN_PATH } from "@/lib/auth/route-access";
import { signOut } from "./actions";

/** Every page under (app) is private. The proxy already turned signed-out visitors away; this checks again. */
export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getAuthedUser();
  if (!user) redirect(LOGIN_PATH);
  await getProfile(); // makes sure the person has a profile row

  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b border-foreground/10 px-6 py-3">
        <span className="font-semibold">ULM</span>
        <form action={signOut} className="flex items-center gap-3 text-sm">
          {user.email ? <span className="opacity-70">{user.email}</span> : null}
          <button type="submit" className="underline underline-offset-4">
            Sign out
          </button>
        </form>
      </header>
      {children}
    </div>
  );
}
