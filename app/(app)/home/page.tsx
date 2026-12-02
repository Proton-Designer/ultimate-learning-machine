import { redirect } from "next/navigation";
import { requirePageUser } from "@/lib/supabase/auth";

/** Where signing in lands: straight on to the library. */
export default async function HomePage() {
  await requirePageUser();
  redirect("/library");
}
